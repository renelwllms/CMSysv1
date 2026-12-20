import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Language, OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { queueReceipt, queueKitchenTicket } from '../../kitchen/kitchen-ticket';
import { OrdersGateway } from '../orders.gateway';
import { OrdersService } from '../orders.service';
import { OrderPaymentMethod } from '../dto/mark-order-paid.dto';
import { CheckoutDto, CheckoutPayDto, CheckoutConfigDto, CheckoutQuoteDto } from './checkout.dto';
import { assertTracking, charge, checkoutDetails, consentVersion, digest, phoneNumber, ProductSnapshot, trackingToken } from './checkout-policy';

export const checkoutInclude = {
  table: true, orderItems: true,
  checkoutProofs: { select: { id: true, mime: true, source: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
  checkoutMessages: { select: { kind: true, status: true, updatedAt: true } },
  payments: { select: { amount: true, cashTendered: true, changeDue: true, paidAt: true, paymentMethod: true } },
} as const;
export const dbNow = async (tx: Prisma.TransactionClient) =>
  (await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`)[0].now;
const minute = 60_000;

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(private db: PrismaService, private orders: OrdersService, private gateway: OrdersGateway) {}

  async config(tx: Prisma.TransactionClient = this.db) {
    return await tx.checkoutSettings.findUnique({ where: { id: 1 } }) ??
      tx.checkoutSettings.upsert({ where: { id: 1 }, create: {}, update: {} });
  }

  async updateConfig(dto: CheckoutConfigDto) {
    for (const key of Object.keys(dto)) {
      if (dto[key] === null) throw new BadRequestException('Configuration values cannot be null');
    }
    if ((dto.readyMessagesEnabled || dto.receiptMessagesEnabled || dto.orderMessagesEnabled) && process.env.QR_WHATSAPP_APPROVED !== 'true') {
      throw new BadRequestException('WhatsApp templates and receipt approval must be confirmed before messaging can be enabled');
    }
    return this.db.checkoutSettings.upsert({ where: { id: 1 }, create: dto, update: dto });
  }

  async publicConfig(tableId?: string) {
    const [config, business, table] = await Promise.all([
      this.config(), this.db.settings.findFirst(),
      tableId && this.db.table.findFirst({ where: { id: tableId, isActive: true }, select: { tableNumber: true } }),
    ]);
    const details = checkoutDetails(config, business);
    const messagingEnabled = process.env.QR_WHATSAPP_APPROVED === 'true' &&
      (config.orderMessagesEnabled || config.receiptMessagesEnabled || config.readyMessagesEnabled) &&
      Boolean(await this.db.whatsAppSettings.findFirst({
        where: { enabled: true, accessToken: { not: null }, businessAccountId: { not: null }, phoneNumberId: { not: null } },
        select: { id: true },
      }));
    return { enabled: config.enabled, messagingEnabled, tableNumber: table ? table.tableNumber : null, methods: details.methods,
      kitchenSound: config.kitchenSound, cashierSound: config.cashierSound,
      taxRate: Number(business?.taxRate ?? 0), serviceChargeRate: Number(business?.serviceChargeRate ?? 0),
      businessName: config.receiptBusinessName || business?.businessName,
      businessAddress: business?.businessAddress, businessWhatsApp: business?.businessWhatsApp,
      logoUrl: business?.logoUrl,
    };
  }

  async uploadAsset(png: Buffer, kind: 'qrisAssetId') {
    return this.db.$transaction(async tx => {
      const asset = await tx.checkoutQrisAsset.create({ data: { png: Uint8Array.from(png) } });
      await tx.checkoutSettings.upsert({ where: { id: 1 }, create: { [kind]: asset.id }, update: { [kind]: asset.id } });
      return { id: asset.id };
    });
  }

  async quote(dto: CheckoutQuoteDto) {
    const result = await this.db.$transaction(tx => this.price(tx, dto, false));
    return { total: result.total, subtotal: result.totalAmount, tax: result.tax, service: result.service };
  }

  private async price(tx: Prisma.TransactionClient, dto: CheckoutQuoteDto, reserve: boolean) {
    const config = await this.config(tx);
    const business = await tx.settings.findFirst();
    const details = checkoutDetails(config, business);
    if (!config.enabled) throw new BadRequestException('QR_CHECKOUT_DISABLED');
    if (!details.methods.includes(dto.paymentMethod)) throw new BadRequestException('PAYMENT_METHOD_UNAVAILABLE');
    const priced = await this.orders.priceItems(tx, dto.items, [], true, reserve);
    if (priced.isCakeOrder) throw new BadRequestException('USE_PREORDER_CHECKOUT');
    const tax = charge(priced.totalAmount, business?.taxRate);
    const service = charge(priced.totalAmount, business?.serviceChargeRate);
    const total = priced.totalAmount.add(tax).add(service);
    if (total.greaterThan(99_999_999.99)) throw new BadRequestException('ORDER_TOTAL_TOO_LARGE');
    return { config, details, ...priced, tax, service, total };
  }

  async submit(dto: CheckoutDto) {
    const checkoutKey = digest(dto.submissionId);
    const checkoutDigest = digest(JSON.stringify([
      dto.tableId, dto.customerName, dto.customerPhone?.trim() || '', dto.consent === true,
      dto.language ?? 'INDONESIAN', dto.notes ?? '', dto.paymentMethod, dto.expectedTotal,
      dto.items.map(line => [line.menuItemId, line.quantity, line.notes ?? '', line.sizeLabel ?? '', line.modifiers ?? []]),
    ]));
    const result = await this.orders.transact(async tx => {
      const existing = await tx.order.findUnique({ where: { checkoutKey }, select: { id: true, orderNumber: true, checkoutDigest: true } });
      if (existing) {
        if (existing.checkoutDigest !== checkoutDigest) throw new ConflictException('SUBMISSION_ALREADY_USED');
        return { id: existing.id, orderNumber: existing.orderNumber, duplicate: true };
      }
      const table = await tx.table.findFirst({ where: { id: dto.tableId, isActive: true } });
      if (!table) throw new BadRequestException('TABLE_UNAVAILABLE');
      const { config, details, orderItems, total, totalAmount, tax, service } = await this.price(tx, dto, true);
      if (!total.equals(dto.expectedTotal)) throw new ConflictException('TOTAL_CHANGED');
      const phone = phoneNumber(dto.customerPhone);
      const now = await dbNow(tx);
      const optedIn = Boolean(phone && dto.consent === true);
      const order = await tx.order.create({
        data: {
          source: 'QR', checkoutKey, checkoutDigest, orderNumber: await this.orders.generateOrderNumber(tx, now),
          customerName: dto.customerName, customerPhone: phone, notes: dto.notes || null, tableId: table.id,
          language: dto.language ?? Language.INDONESIAN, totalAmount: total, checkoutSubtotal: totalAmount,
          checkoutTax: tax, checkoutService: service, checkoutDiscount: 0,
          status: OrderStatus.AWAITING_PAYMENT, checkoutMethod: dto.paymentMethod, checkoutDetails: details,
          createdAt: now, expiresAt: new Date(now.getTime() + config.expiryMinutes * minute),
          consentStatus: phone ? optedIn ? 'GRANTED' : 'DECLINED' : 'NO_NUMBER',
          consentAt: now, consentVersion,
          orderItems: { create: orderItems },
          checkoutEvents: { create: { action: 'SUBMITTED' } },
          checkoutMessages: { create: { kind: 'ORDER', status: optedIn && config.orderMessagesEnabled ? 'QUEUED' : 'SKIPPED' } },
        },
        select: { id: true, orderNumber: true },
      });
      return { ...order, duplicate: false };
    });
    if (!result.duplicate) { this.gateway.emitOrderCreated(result); this.gateway.emitCheckoutAlert(); }
    return { id: result.id, orderNumber: result.orderNumber, token: trackingToken(result.id) };
  }

  async track(id: string, authorization?: string) {
    assertTracking(id, authorization);
    const [order, now, config, business] = await Promise.all([
      this.db.order.findFirst({ where: { id, checkoutKey: { not: null } }, include: checkoutInclude }),
      dbNow(this.db), this.config(), this.db.settings.findFirst(),
    ]);
    if (!order) throw new NotFoundException('Order not found');
    const method = order.checkoutMethod as OrderPaymentMethod;
    const details = order.checkoutDetails as unknown as ReturnType<typeof checkoutDetails>;
    const underReview = order.checkoutProofs.some(proof => proof.status === 'PENDING');
    return {
      id, source: order.source, orderNumber: order.orderNumber, tableNumber: order.table?.tableNumber, tableId: order.tableId,
      status: order.status, language: order.language, paymentStatus: order.paymentStatus,
      expiresAt: order.expiresAt, serverTime: now, proofRejection: order.proofRejection, underReview,
      total: order.totalAmount, subtotal: order.checkoutSubtotal, tax: order.checkoutTax, service: order.checkoutService,
      businessWhatsApp: business?.businessWhatsApp,
      orderMessageStatus: order.checkoutMessages.find(message => message.kind === 'ORDER')?.status ?? 'SKIPPED',
      method, methods: details.methods, instruction: details.instructions[method], notes: order.notes,
      proofEnabled: config.proofUploadsEnabled && method !== 'CASH' && order.status === 'AWAITING_PAYMENT',
      qrisAssetId: method === 'QRIS' ? details.qrisAssetId : null,
      bank: method === 'BANK_TRANSFER' ? { name: details.bankName, number: details.bankNumber, holder: details.bankHolder } : null,
      businessName: config.receiptBusinessName || business?.businessName,
      logoUrl: business?.logoUrl,
      items: order.orderItems.map(item => ({
        id: item.id, name: (item.productSnapshot as ProductSnapshot).name, nameId: (item.productSnapshot as ProductSnapshot).nameId,
        modifiers: (item.productSnapshot as ProductSnapshot).modifiers, quantity: item.quantity, notes: item.notes,
        size: item.sizeLabel, unitPrice: item.unitPrice, subtotal: item.subtotal,
      })),
    };
  }

  async list(search?: string, method?: string, before?: string, tab?: string) {
    const filter = search?.trim().slice(0, 120);
    const groups: Record<string, Prisma.OrderWhereInput> = {
      awaiting: { status: 'AWAITING_PAYMENT', checkoutProofs: { none: { status: 'PENDING' } } },
      review: { status: 'AWAITING_PAYMENT', checkoutProofs: { some: { status: 'PENDING' } } },
      paid: { paymentStatus: 'PAID' },
      closed: { status: { in: ['EXPIRED', 'CANCELLED'] } },
    };
    const rows = await this.db.order.findMany({
      where: { checkoutKey: { not: null }, ...(!filter && tab && groups[tab]), ...(method && { checkoutMethod: method }),
        ...(before && { createdAt: { lt: new Date(before) } }), ...(filter && { OR: [
          { orderNumber: { contains: filter, mode: 'insensitive' } },
          { customerName: { contains: filter, mode: 'insensitive' } },
          { table: { tableNumber: { contains: filter, mode: 'insensitive' } } },
        ] }),
      },
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, source: true, orderNumber: true, customerName: true,
        status: true, paymentStatus: true, totalAmount: true, checkoutMethod: true, createdAt: true,
        expiresAt: true, proofReviewUntil: true, receiptNumber: true, consentStatus: true, cashierName: true, notes: true,
        checkoutSubtotal: true, checkoutTax: true, checkoutService: true, checkoutDiscount: true, ...checkoutInclude,
      },
    });
    const unassigned = await this.db.checkoutProof.findMany({ where: { orderId: null, status: 'UNASSIGNED' },
      select: { id: true, source: true, createdAt: true, mime: true,
        sender: true }, orderBy: { createdAt: 'desc' }, take: 100 });
    const candidates = unassigned.length ? await this.db.order.findMany({
      where: { checkoutKey: { not: null }, status: 'AWAITING_PAYMENT', checkoutMethod: { not: 'CASH' },
        customerPhone: { in: [...new Set(unassigned.flatMap(row => row.sender ? [row.sender] : []))] } },
      select: { id: true, customerPhone: true, orderNumber: true, customerName: true, table: { select: { tableNumber: true } } },
    }) : [];
    return { rows, serverTime: await dbNow(this.db), unassigned: unassigned.map(({ sender, ...proof }) => ({
      ...proof, candidates: candidates.filter(item => item.customerPhone === sender).map(({ customerPhone, ...item }) => item),
    })) };
  }

  private async pending(tx: Prisma.TransactionClient, id: string) {
    const order = await tx.order.findFirst({ where: { id, checkoutKey: { not: null } }, include: checkoutInclude });
    if (!order || order.status !== 'AWAITING_PAYMENT' || order.paymentStatus !== 'PENDING') {
      throw new ConflictException('ORDER_NOT_AWAITING_PAYMENT');
    }
    return order;
  }

  private async event(tx: Prisma.TransactionClient, id: string, action: string, actorId?: string, detail?: Prisma.InputJsonValue) {
    await tx.checkoutEvent.create({ data: { orderId: id, action, actorId, detail } });
  }

  async confirm(id: string, actor: { id: string }, dto: CheckoutPayDto) {
    const order = await this.orders.transact(async tx => {
      const current = await tx.order.findFirst({ where: { id, checkoutKey: { not: null } }, include: checkoutInclude });
      if (current?.paymentStatus === 'PAID') {
        const prior = current.payments.find(payment => payment.paidAt);
        if (prior?.paymentMethod !== dto.paymentMethod || !prior.amount.equals(dto.amount) ||
          (prior.cashTendered ? !prior.cashTendered.equals(dto.cashTendered ?? -1) : dto.cashTendered != null)) {
          throw new ConflictException('PAYMENT_ALREADY_RECORDED');
        }
        return current;
      }
      const awaiting = await this.pending(tx, id);
      const now = await dbNow(tx);
      if (awaiting.expiresAt && awaiting.expiresAt <= now && !awaiting.checkoutProofs.some(p => p.status === 'PENDING') &&
        !(awaiting.activePaymentUntil && awaiting.activePaymentUntil > now)) throw new ConflictException('PAYMENT_EXPIRED');
      if (awaiting.checkoutMethod !== dto.paymentMethod || !awaiting.totalAmount.equals(dto.amount)) {
        throw new BadRequestException('PAYMENT_AMOUNT_OR_METHOD_MISMATCH');
      }
      if (dto.paymentMethod === 'CASH' ? dto.cashTendered == null || dto.cashTendered < dto.amount : dto.cashTendered != null) {
        throw new BadRequestException('INVALID_CASH_TENDERED');
      }
      const cashier = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { fullName: true } });
      const config = await this.config(tx);
      const paid = await tx.order.update({
        where: { id }, data: {
          status: 'PAID', paymentStatus: 'PAID', paidAt: now, staffId: actor.id, cashierName: cashier.fullName,
          receiptNumber: 'RCT-' + awaiting.orderNumber.replace(/^ORD-/, ''), proofReviewUntil: null,
          activePaymentUntil: null, payments: { create: {
            amount: awaiting.totalAmount, paymentMethod: dto.paymentMethod, status: 'PAID', paidAt: now,
            cashierId: actor.id, cashTendered: dto.cashTendered,
            changeDue: dto.cashTendered == null ? null : new Prisma.Decimal(dto.cashTendered).sub(awaiting.totalAmount),
          } },
        },
        include: { table: true, orderItems: { include: { menuItem: true } } },
      });
      await tx.checkoutProof.updateMany({ where: { orderId: id, status: 'PENDING' }, data: { status: 'REVIEWED' } });
      await tx.checkoutMessage.updateMany({ where: { orderId: id, kind: 'ORDER', status: 'QUEUED' }, data: { status: 'SKIPPED' } });
      await tx.checkoutMessage.create({ data: { orderId: id, kind: 'RECEIPT', status:
        awaiting.consentStatus === 'GRANTED' && awaiting.customerPhone && config.receiptMessagesEnabled ? 'QUEUED' : 'SKIPPED' } });
      await this.event(tx, id, 'PAYMENT_CONFIRMED', actor.id, { method: dto.paymentMethod, amount: dto.amount, cashTendered: dto.cashTendered });
      await queueReceipt(tx, paid, dto.paymentMethod);
      await queueKitchenTicket(tx, paid);
      return paid;
    });
    this.gateway.emitOrderPaymentUpdated(order);
    return { id, receiptNumber: order.receiptNumber };
  }

  async changeMethod(id: string, method: OrderPaymentMethod, actorId: string) {
    const order = await this.orders.transact(async tx => {
      const order = await this.pending(tx, id);
      if (order.checkoutMethod === method) return order;
      if (order.checkoutProofs.some(p => p.status === 'PENDING')) throw new ConflictException('REVIEW_PAYMENT_PROOF_FIRST');
      const details = checkoutDetails(await this.config(tx), await tx.settings.findFirst());
      if (!details.methods.includes(method)) throw new BadRequestException('PAYMENT_METHOD_UNAVAILABLE');
      const updated = await tx.order.update({ where: { id }, data: { checkoutMethod: method, checkoutDetails: details } });
      await this.event(tx, id, 'PAYMENT_METHOD_CHANGED', actorId, { from: order.checkoutMethod, to: method });
      return updated;
    });
    this.gateway.emitOrderUpdated(order);
    return { id };
  }

  async reject(id: string, reason: string, actorId: string) {
    const order = await this.orders.transact(async tx => {
      await this.pending(tx, id);
      const result = await tx.checkoutProof.updateMany({ where: { orderId: id, status: 'PENDING' }, data: { status: 'REJECTED' } });
      if (!result.count) throw new ConflictException('NO_PROOF_TO_REVIEW');
      await this.event(tx, id, 'PROOF_REJECTED', actorId, { reason });
      return tx.order.update({ where: { id }, data: { proofReviewUntil: null, proofRejection: reason } });
    });
    this.gateway.emitOrderUpdated(order);
    return { id };
  }

  async addProof(id: string | null, data: { fingerprint: string; content: Buffer; mime: string; source: string; providerId?: string; sender?: string }) {
    const existing = await this.orders.transact(async tx => {
      if (data.providerId) {
        const duplicate = await tx.checkoutProof.findUnique({ where: { providerId: data.providerId }, select: { id: true } });
        if (duplicate) return { ...duplicate, created: false };
      }
      if (id) {
        const duplicate = await tx.checkoutProof.findUnique({ where: { orderId_fingerprint: { orderId: id, fingerprint: data.fingerprint } }, select: { id: true } });
        if (duplicate) return { ...duplicate, created: false };
        await this.prepareProof(tx, id, data.sender);
      }
      const proof = await tx.checkoutProof.create({
        data: { ...data, content: Uint8Array.from(data.content), orderId: id, status: id ? 'PENDING' : 'UNASSIGNED' }, select: { id: true },
      });
      if (id) await this.event(tx, id, 'PROOF_RECEIVED', undefined, { proofId: proof.id, source: data.source });
      return { ...proof, created: true };
    });
    if (existing.created) { this.gateway.emitOrderUpdated({ id: id ?? existing.id }); this.gateway.emitCheckoutAlert(); }
    return { id: existing.id };
  }

  async assignProof(proofId: string, orderId: string, actorId: string) {
    const order = await this.orders.transact(async tx => {
      const proof = await tx.checkoutProof.findFirst({ where: { id: proofId, status: 'UNASSIGNED' }, select: { sender: true, fingerprint: true } });
      if (!proof?.sender) throw new NotFoundException('Unassigned proof not found');
      const order = await this.prepareProof(tx, orderId, proof.sender);
      const duplicate = await tx.checkoutProof.findUnique({ where: { orderId_fingerprint: { orderId, fingerprint: proof.fingerprint } }, select: { id: true } });
      await tx.checkoutProof.update({ where: { id: proofId }, data: duplicate
        ? { status: 'DUPLICATE' } : { status: 'PENDING', orderId } });
      await this.event(tx, orderId, duplicate ? 'PROOF_DUPLICATE' : 'PROOF_ASSIGNED', actorId, { proofId });
      return order;
    });
    this.gateway.emitOrderUpdated(order);
    return { id: orderId };
  }

  private async prepareProof(tx: Prisma.TransactionClient, id: string, sender?: string) {
    const order = await this.pending(tx, id);
    const now = await dbNow(tx);
    const config = await this.config(tx);
    if (!config.proofUploadsEnabled || order.checkoutMethod === 'CASH' || (sender && sender !== order.customerPhone) ||
      (order.expiresAt && order.expiresAt <= now && !order.checkoutProofs.some(p => p.status === 'PENDING') &&
        !(sender && order.activePaymentUntil && order.activePaymentUntil > now))) {
      throw new ConflictException('PROOF_NOT_ACCEPTED');
    }
    return tx.order.update({ where: { id }, data: {
      ...(sender && { activePaymentUntil: null }), proofRejection: null, proofReviewUntil: order.proofReviewUntil ?? new Date(now.getTime() + config.reviewMinutes * minute),
    } });
  }

  async close(id: string, actorId?: string) {
    const order = await this.orders.transact(async tx => {
      const order = await this.orders.findOne(id, tx);
      const expectedStatus = actorId ? 'CANCELLED' : 'EXPIRED';
      if (!order.checkoutKey || order.status !== 'AWAITING_PAYMENT' || order.paymentStatus !== 'PENDING') {
        if (!actorId || order.status === expectedStatus) return;
        throw new ConflictException('ORDER_NOT_AWAITING_PAYMENT');
      }
      const now = await dbNow(tx);
      if (order.activePaymentUntil && order.activePaymentUntil > now) {
        if (!actorId) return;
        throw new ConflictException('PAYMENT_IN_PROGRESS');
      }
      const proof = await tx.checkoutProof.findFirst({ where: { orderId: id, status: 'PENDING' }, select: { id: true } });
      if (proof) {
        if (!actorId) return;
        throw new ConflictException('REVIEW_PAYMENT_PROOF_FIRST');
      }
      if (!actorId && (!order.expiresAt || order.expiresAt > now || order.isCakeOrder)) return;
      await this.orders.releaseStock(tx, order);
      await this.event(tx, id, expectedStatus, actorId);
      await tx.checkoutMessage.updateMany({ where: { orderId: id, kind: 'ORDER', status: 'QUEUED' }, data: { status: 'SKIPPED' } });
      return tx.order.update({ where: { id }, data: { status: expectedStatus, autoCleared: !actorId, autoClearedAt: actorId ? null : now } });
    });
    if (order) this.gateway.emitOrderStatusChanged(order);
    return { id };
  }

  @Cron('*/15 * * * * *', { waitForCompletion: true })
  async expire() {
    const expired = await this.db.order.findMany({
      where: { checkoutKey: { not: null }, status: 'AWAITING_PAYMENT', paymentStatus: 'PENDING',
        expiresAt: { lte: await dbNow(this.db) }, checkoutProofs: { none: { status: 'PENDING' } },
        OR: [{ activePaymentUntil: null }, { activePaymentUntil: { lte: await dbNow(this.db) } }], isCakeOrder: false },
      select: { id: true }, take: 100, orderBy: { expiresAt: 'asc' },
    });
    for (const row of expired) {
      try { await this.close(row.id); } catch { this.logger.warn('A QR order expiry will be retried'); }
    }
  }
}
