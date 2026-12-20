import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrderDto, CreateWalkInDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderStatus, PaymentStatus, Prisma } from '@prisma/client';
import { OrderPaymentMethod } from './dto/mark-order-paid.dto';
import { queueReceipt, queueKitchenTicket } from '../kitchen/kitchen-ticket';
import { OrdersGateway } from './orders.gateway';
import { phoneNumber, consentVersion, productModifiers } from './checkout/checkout-policy';

const CATEGORY_CAKES = 'CAKES';
const CATEGORY_CABINET = 'CABINET_FOOD';
const closedStatuses: OrderStatus[] = [OrderStatus.CANCELLED, OrderStatus.REJECTED, OrderStatus.EXPIRED];
const orderDetails = { orderItems: { include: { menuItem: true } }, table: true } as const;

const paymentSummary = { select: { amount: true, status: true, cashTendered: true, changeDue: true } } as const;

@Injectable()
export class OrdersService {
  private readonly businessClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.BUSINESS_TIME_ZONE || 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  });

  constructor(
    private prisma: PrismaService,
    private ordersGateway: OrdersGateway,
  ) {}

  private businessDate(date: Date) {
    const parts = Object.fromEntries(this.businessClock.formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  private businessDateStart(date: string) {
    const midnightUtc = Date.parse(date);
    let before = midnightUtc - 86_400_000;
    let after = midnightUtc + 86_400_000;
    while (after - before > 1) {
      const middle = Math.floor((before + after) / 2);
      if (this.businessDate(new Date(middle)) < date) before = middle;
      else after = middle;
    }
    return new Date(after);
  }

  private paymentDateFilter(start: Date, end: Date): Prisma.OrderWhereInput {
    const range = { gte: start, lt: end };
    return {
      paymentStatus: PaymentStatus.PAID,
      OR: [{ paidAt: range }, { paidAt: null, createdAt: range }],
    };
  }

  async transact<Result>(work: (tx: Prisma.TransactionClient) => Promise<Result>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(work, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        const retryable = error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' ||
            (error.code === 'P2002' && Array.isArray(error.meta?.target) &&
              error.meta.target.some(column => ['orderNumber', 'checkoutKey', 'fingerprint'].includes(column))));
        if (!retryable || attempt >= 5) throw error;
        await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1) + Math.random() * 20));
      }
    }
  }

  async priceItems(
    tx: Prisma.TransactionClient,
    items: (CreateOrderDto['items'][number] & { modifiers?: string[] })[],
    previousItems: { menuItemId: string; quantity: number }[] = [],
    snapshot = false,
    reserve = true,
  ) {
    let totalAmount = new Prisma.Decimal(0);
    let isCakeOrder = false;
    const quantities = new Map<string, number>();
    for (const item of previousItems) {
      quantities.set(item.menuItemId, (quantities.get(item.menuItemId) ?? 0) - item.quantity);
    }
    for (const item of items) {
      quantities.set(item.menuItemId, (quantities.get(item.menuItemId) ?? 0) + item.quantity);
    }
    const menu = await tx.menuItem.findMany({ where: { id: { in: [...quantities.keys()] } } });
    const menuById = new Map(menu.map(item => [item.id, item]));
    const orderItems = items.map(item => {
      const menuItem = menuById.get(item.menuItemId);
      if (!menuItem) throw new NotFoundException(`Menu item ${item.menuItemId} not found`);
      const change = quantities.get(item.menuItemId) ?? 0;
      if (!menuItem.isActive || (!menuItem.isAvailable &&
        (menuItem.category !== CATEGORY_CABINET || change > 0))) {
        throw new BadRequestException(`${menuItem.name} is not available`);
      }
      isCakeOrder ||= menuItem.category === CATEGORY_CAKES;
      let unitPrice = menuItem.price;
      if (item.sizeLabel) {
        const size = Array.isArray(menuItem.sizes)
          ? (menuItem.sizes as { label: string; price: number }[]).find(size => size.label === item.sizeLabel)
          : undefined;
        if (!size) throw new BadRequestException(`Size ${item.sizeLabel} not available for ${menuItem.name}`);
        unitPrice = new Prisma.Decimal(size.price);
      }
      if (snapshot && !item.sizeLabel && Array.isArray(menuItem.sizes) && menuItem.sizes.length) {
        throw new BadRequestException('SELECT_SIZE');
      }
      const { modifiers, ...line } = item;
      const selected = (modifiers ?? []).map(label => {
        const option = productModifiers(menuItem.modifiers).find(choice => choice.label === label);
        if (!option) throw new BadRequestException('INVALID_MODIFIER');
        unitPrice = unitPrice.add(option.price);
        return option;
      });
      const subtotal = unitPrice.mul(item.quantity);
      totalAmount = totalAmount.add(subtotal);
      return { ...line, unitPrice, subtotal, ...(snapshot && {
        productSnapshot: { name: menuItem.name, nameId: menuItem.nameId, category: menuItem.category, modifiers: selected },
      }) };
    });

    for (const menuItem of menu) {
      const change = quantities.get(menuItem.id) ?? 0;
      if (menuItem.category === CATEGORY_CABINET && change !== 0) {
        if (change > (menuItem.stockQty ?? 0)) {
          throw new BadRequestException(snapshot ? 'INSUFFICIENT_STOCK' : `Insufficient stock for ${menuItem.name}`);
        }
        if (reserve) await this.adjustStock(tx, menuItem, change);
      }
    }
    return { orderItems, totalAmount, isCakeOrder };
  }

  private async adjustStock(
    tx: Prisma.TransactionClient,
    menuItem: { id: string; name: string; stockQty: number | null; isAvailable: boolean },
    change: number,
  ) {
    const priorStock = menuItem.stockQty ?? 0;
    const stockQty = priorStock - change;
    if (stockQty < 0) throw new BadRequestException(`Insufficient stock for ${menuItem.name}`);
    await tx.menuItem.update({
      where: { id: menuItem.id },
      data: { stockQty, isAvailable: stockQty > 0 && (priorStock === 0 || menuItem.isAvailable) },
    });
  }

  async create(createOrderDto: CreateWalkInDto, staffId?: string) {
    const order = await this.transact(async tx => {
      if (createOrderDto.tableId) {
        const table = await tx.table.findFirst({ where: { id: createOrderDto.tableId, isActive: true } });
        if (!table) throw new BadRequestException('This table is unavailable');
      }
      const { orderItems, totalAmount, isCakeOrder } = await this.priceItems(tx, createOrderDto.items);
      const orderNumber = await this.generateOrderNumber(tx);
      const settings = await tx.settings.findFirst();
      const checkoutEnabled = (await tx.checkoutSettings.findUnique({ where: { id: 1 } }))?.enabled;
      if (checkoutEnabled && !staffId) {
        const products = await tx.menuItem.findMany({ where: { id: { in: createOrderDto.items.map(item => item.menuItemId) } },
          select: { category: true } });
        if (products.some(product => product.category !== CATEGORY_CAKES)) throw new BadRequestException('USE_QR_CHECKOUT');
      }
      const holdForPayment = Boolean(staffId || checkoutEnabled) && !isCakeOrder;
      const phone = createOrderDto.customerPhone?.trim() || null;
      let recipient: string | null = null;
      if (staffId && createOrderDto.consent && phone) {
        try { recipient = phoneNumber(phone); }
        catch (error) { if (!(error instanceof BadRequestException)) throw error; }
      }
      const requiresApproval = settings?.orderApprovalMode === 'REQUIRES_APPROVAL';
      const created = await tx.order.create({
        data: {
          orderNumber,
          customerName: createOrderDto.customerName?.trim() || 'Walk-in customer',
          source: staffId ? 'CASHIER' : 'QR',
          customerPhone: recipient || phone,
          consentStatus: recipient ? 'GRANTED' : phone ? 'DECLINED' : 'NO_NUMBER',
          consentAt: new Date(), consentVersion,
          language: createOrderDto.language,
          tableId: createOrderDto.tableId,
          notes: createOrderDto.notes,
          totalAmount,
          isCakeOrder,
          cakePickupDate: createOrderDto.cakePickupDate,
          cakeNotes: createOrderDto.cakeNotes,
          status: holdForPayment ? OrderStatus.PENDING : requiresApproval ? OrderStatus.PENDING_APPROVAL : OrderStatus.WAITING,
          paymentStatus: PaymentStatus.PENDING,
          staffId,
          ...(isCakeOrder && {
            downPaymentAmount: totalAmount.mul(0.5).toDecimalPlaces(2),
            downPaymentDueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
          }),
          orderItems: { create: orderItems },
        },
        include: orderDetails,
      });
      if (!requiresApproval && !holdForPayment) await queueKitchenTicket(tx, created);
      return created;
    });
    this.ordersGateway.emitOrderCreated(order);
    return order;
  }

  async lookupStatus(orderNumber: string, phone: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        orderNumber,
        checkoutKey: null,
        customerPhone: phone,
        tableCleared: false,
      },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    if (!order) {
      throw new NotFoundException('No active order found for this table/phone combination');
    }

    return order;
  }

  async clearTable(orderNumber: string, phone: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        orderNumber,
        checkoutKey: null,
        customerPhone: phone,
        status: {
          in: [OrderStatus.COMPLETED, OrderStatus.CANCELLED, OrderStatus.REJECTED],
        },
        tableCleared: false,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    if (!order) {
      throw new NotFoundException('No completed or closed order found to clear for this table/phone');
    }

    return this.prisma.order.update({
      where: { id: order.id },
      data: {
        tableCleared: true,
        tableClearedAt: new Date(),
        tableId: null,
      },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
      },
    });
  }

  async findAll(status?: OrderStatus, paymentStatus?: PaymentStatus) {
    const where: any = {};

    if (status) {
      where.status = status;
    }

    if (paymentStatus) {
      where.paymentStatus = paymentStatus;
    }

    return this.prisma.order.findMany({
      where,
      include: {
        ...(paymentStatus === PaymentStatus.PENDING && {
          checkoutProofs: {
            where: { status: 'PENDING' },
            select: { id: true, source: true, mime: true },
          },
        }),
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
        payments: paymentSummary,
        staff: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, tx: Prisma.TransactionClient = this.prisma) {
    const order = await tx.order.findUnique({
      where: { id },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
        staff: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        payments: true,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with ID ${id} not found`);
    }

    return order;
  }

  async findByOrderNumber(orderNumber: string) {
    const order = await this.prisma.order.findUnique({
      where: { orderNumber },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
        staff: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderNumber} not found`);
    }

    return order;
  }

  async update(id: string, updateOrderDto: UpdateOrderDto) {
    const updatedOrder = await this.transact(async tx => {
      const order = await this.findOne(id, tx);
      if (order.checkoutKey) throw new BadRequestException('QR order details are immutable');
      if (order.cookingStartedAt || order.completedAt ||
        ([OrderStatus.COOKING, OrderStatus.COMPLETED, ...closedStatuses] as OrderStatus[]).includes(order.status)) {
        throw new BadRequestException('This order can no longer be edited');
      }

      const { items, customerName, customerPhone, tableId, notes, cakePickupDate, cakeNotes } = updateOrderDto;
      if (items && (order.paymentStatus === PaymentStatus.PAID || order.paymentStatus === PaymentStatus.PARTIAL)) {
        throw new BadRequestException('Order items cannot change after payment has been recorded');
      }
      const priced = items && await this.priceItems(
        tx,
        items.map(item => ({ ...item, quantity: item.quantity ?? 1 })),
        order.orderItems,
      );
      return tx.order.update({
        where: { id },
        data: {
          customerName: customerName ?? undefined,
          customerPhone: customerPhone?.trim() || undefined,
          ...(customerPhone?.trim() && customerPhone.trim() !== order.customerPhone && {
            consentStatus: 'DECLINED', consentAt: new Date(),
          }),
          tableId,
          notes,
          cakePickupDate,
          cakeNotes,
          ...(priced && {
            totalAmount: priced.totalAmount,
            isCakeOrder: priced.isCakeOrder,
            downPaymentAmount: priced.isCakeOrder ? priced.totalAmount.mul(0.5).toDecimalPlaces(2) : null,
            downPaymentDueDate: priced.isCakeOrder
              ? order.downPaymentDueDate ?? new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
              : null,
            orderItems: { deleteMany: {}, create: priced.orderItems },
          }),
        },
        include: orderDetails,
      });
    });
    this.ordersGateway.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async updateStatus(id: string, { status }: UpdateOrderStatusDto, staffId?: string, stationId?: string) {
    if (stationId && !([OrderStatus.COOKING, OrderStatus.READY, OrderStatus.COMPLETED] as OrderStatus[]).includes(status)) {
      throw new BadRequestException('Invalid kitchen action');
    }
    if (status === OrderStatus.CANCELLED) return this.cancelOrder(id, staffId);
    if (status === OrderStatus.REJECTED) return this.rejectOrder(id, staffId);
    const updatedOrder = await this.transact(async tx => {
      const order = await this.findOne(id, tx);
      if (stationId) {
        const station = await tx.kitchenStation.findFirst({
          where: { id: stationId, revokedAt: null, pairedAt: { not: null }, expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (!station) throw new BadRequestException('Kitchen station pairing expired');
        const expected = status === OrderStatus.COMPLETED ? OrderStatus.READY : status === OrderStatus.COOKING ? OrderStatus.WAITING : OrderStatus.COOKING;
        if (!order.checkoutKey && order.status !== expected && order.status !== status) throw new BadRequestException('Order has left this kitchen queue');
      }
      if (order.status === status) return order;
      if (order.status === OrderStatus.PENDING_APPROVAL) throw new BadRequestException('Approve the order first');
      if (order.checkoutKey) {
        const next: Partial<Record<OrderStatus, OrderStatus>> = { PAID: 'COOKING', COOKING: 'READY', READY: 'COMPLETED' };
        if (order.paymentStatus !== PaymentStatus.PAID || next[order.status] !== status) {
          throw new BadRequestException('Invalid QR preparation transition');
        }
        await tx.checkoutEvent.create({ data: { orderId: id, actorId: staffId ?? stationId, action: status } });
      }
      if (!order.checkoutKey && !order.isCakeOrder && order.paymentStatus !== PaymentStatus.PAID &&
        (order.source === 'CASHIER' || (await tx.checkoutSettings.findUnique({ where: { id: 1 } }))?.enabled)) {
        throw new BadRequestException('Payment is required before preparation');
      }
      if (closedStatuses.includes(order.status) || order.status === OrderStatus.COMPLETED) {
        throw new BadRequestException('A closed order cannot change status');
      }
      if (status === OrderStatus.PAID && order.paymentStatus !== PaymentStatus.PAID) {
        throw new BadRequestException('Use the payment action to record payment');
      }
      const now = new Date();
      const elapsed = (start: Date) => Math.floor((now.getTime() - start.getTime()) / 60000);
      const changed = await tx.order.update({
        where: { id },
        data: {
          status,
          staffId: order.checkoutKey ? undefined : staffId,
          ...(status === OrderStatus.READY && { readyAt: now }),
          ...(status === OrderStatus.COOKING && !order.cookingStartedAt && {
            cookingStartedAt: now,
            preparationDuration: elapsed(order.createdAt),
          }),
          ...(status === OrderStatus.COMPLETED && {
            completedAt: now,
            totalDuration: elapsed(order.createdAt),
            ...(order.cookingStartedAt && { cookingDuration: elapsed(order.cookingStartedAt) }),
          }),
        },
        include: { ...orderDetails, payments: paymentSummary },
      });
      if (status === OrderStatus.WAITING || status === OrderStatus.COOKING) await queueKitchenTicket(tx, changed);
      if (status === OrderStatus.READY && changed.paymentStatus === 'PAID' && changed.customerPhone &&
          changed.consentStatus === 'GRANTED' && changed.consentVersion === consentVersion && (await tx.checkoutSettings.findUnique({ where: { id: 1 } }))?.readyMessagesEnabled) {
        await tx.checkoutMessage.createMany({ data: [{ orderId: id, kind: 'READY', status: 'QUEUED' }], skipDuplicates: true });
      }
      if (stationId) await tx.kitchenStationAction.create({ data: { stationId, orderId: id, status } });
      return changed;
    });
    this.ordersGateway.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async markAsPaid(id: string, staffId: string, paymentMethod: OrderPaymentMethod, cashTendered?: number) {
    if (cashTendered !== undefined && paymentMethod !== OrderPaymentMethod.CASH) {
      throw new BadRequestException('Cash tendered is only valid for cash payments');
    }
    const updatedOrder = await this.transact(async tx => {
      const order = await this.findOne(id, tx);
      if (order.checkoutKey) throw new BadRequestException('Use QR Payments to collect this order');
      if (order.paymentStatus === PaymentStatus.PAID) return order;
      if (closedStatuses.includes(order.status)) {
        throw new BadRequestException('Cannot collect payment for a closed order');
      }
      if (order.status === OrderStatus.PENDING_APPROVAL) {
        throw new BadRequestException('Approve the order before collecting payment');
      }
      const previouslyPaid = order.payments
        .filter(payment => payment.status === PaymentStatus.PAID || payment.status === PaymentStatus.PARTIAL)
        .reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
      if (order.paymentStatus === PaymentStatus.PARTIAL && previouslyPaid.isZero()) {
        throw new BadRequestException('Reconcile the existing deposit before collecting the balance');
      }
      const amount = order.totalAmount.sub(previouslyPaid);
      if (amount.isNegative()) throw new BadRequestException('Recorded payments exceed the order total');
      const changeDue = cashTendered === undefined ? null : new Prisma.Decimal(cashTendered).sub(amount);
      if (changeDue?.isNegative()) {
        throw new BadRequestException('Cash tendered is less than the outstanding balance');
      }
      const paidAt = new Date();
      const release = order.status === OrderStatus.PENDING && !order.isCakeOrder;
      const approval = release && (await tx.settings.findFirst())?.orderApprovalMode === 'REQUIRES_APPROVAL';
      const cashier = await tx.user.findUnique({ where: { id: staffId }, select: { fullName: true } });
      const config = await tx.checkoutSettings.findUnique({ where: { id: 1 } });
      const paid = await tx.order.update({
        where: { id },
        data: {
          status: approval ? OrderStatus.PENDING_APPROVAL : release ? OrderStatus.WAITING : undefined,
          receiptNumber: 'RCT-' + order.orderNumber.replace(/^ORD-/, ''),
          cashierName: cashier?.fullName,
          checkoutMessages: { create: { kind: 'RECEIPT', status:
            order.customerPhone && order.consentStatus === 'GRANTED' && config?.receiptMessagesEnabled ? 'QUEUED' : 'SKIPPED' } },
          paymentStatus: PaymentStatus.PAID,
          paidAt,
          staffId,
          payments: { create: { cashierId: staffId, amount, paymentMethod, cashTendered, changeDue, paidAt, status: PaymentStatus.PAID } },
        },
        include: { ...orderDetails, payments: true },
      });
      await queueReceipt(tx, paid, paymentMethod);
      if (release && !approval) await queueKitchenTicket(tx, paid);
      return paid;
    });
    this.ordersGateway.emitOrderPaymentUpdated(updatedOrder);
    return updatedOrder;
  }

  async getKitchenOrders() {
    // Get settings to check order approval mode
    const settings = await this.prisma.settings.findFirst();
    const requiresApproval = settings?.orderApprovalMode === 'REQUIRES_APPROVAL';

    // Define which statuses should be shown in kitchen
    let kitchenStatuses: OrderStatus[] = [OrderStatus.WAITING, OrderStatus.COOKING, OrderStatus.READY];

    // If approval mode is enabled, also show APPROVED orders
    // (they will move to WAITING when staff approves)
    if (requiresApproval) {
      kitchenStatuses = [OrderStatus.APPROVED, OrderStatus.WAITING, OrderStatus.COOKING, OrderStatus.READY];
    }

    const guarded = (await this.prisma.checkoutSettings.findUnique({ where: { id: 1 } }))?.enabled;
    return this.prisma.order.findMany({
      where: { OR: [
        { checkoutKey: null, status: { in: kitchenStatuses }, ...(guarded && {
          OR: [{ isCakeOrder: true }, { paymentStatus: PaymentStatus.PAID }],
        }) },
        { checkoutKey: { not: null }, paymentStatus: PaymentStatus.PAID,
          status: { in: [OrderStatus.PAID, OrderStatus.COOKING, OrderStatus.READY] } },
      ] },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
      },
      orderBy: { createdAt: 'asc' },
    }).then(orders => orders.map(kitchenView));
  }

  async getOrdersByCustomerPhone(phone: string) {
    return this.prisma.order.findMany({
      where: { customerPhone: phone },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
        staff: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async searchOrders(phone?: string, orderNumber?: string) {
    if (!phone && !orderNumber) {
      throw new BadRequestException('Phone number or order number is required');
    }

    if (orderNumber) {
      const order = await this.findByOrderNumber(orderNumber);
      return [order];
    }

    const activeStatuses: OrderStatus[] = [
      OrderStatus.PENDING,
      OrderStatus.PAID,
      OrderStatus.PENDING_APPROVAL,
      OrderStatus.APPROVED,
      OrderStatus.WAITING,
      OrderStatus.COOKING,
      OrderStatus.READY,
    ];

    return this.prisma.order.findMany({
      where: {
        customerPhone: phone,
        status: {
          in: activeStatuses,
        },
        tableCleared: false,
      },
      include: {
        orderItems: {
          include: {
            menuItem: true,
          },
        },
        table: true,
        staff: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancelOrder(id: string, staffId?: string) {
    return this.closeOrder(id, OrderStatus.CANCELLED, staffId);
  }

  async approveOrder(id: string, staffId?: string) {
    const updatedOrder = await this.transact(async tx => {
      const order = await this.findOne(id, tx);
      if (order.status !== OrderStatus.PENDING_APPROVAL) {
        throw new BadRequestException('Only pending approval orders can be approved');
      }
      const hold = !order.isCakeOrder && order.paymentStatus !== PaymentStatus.PAID &&
        (await tx.checkoutSettings.findUnique({ where: { id: 1 } }))?.enabled;
      const approved = await tx.order.update({
        where: { id },
        data: { status: hold ? OrderStatus.PENDING : OrderStatus.WAITING, staffId },
        include: { ...orderDetails, payments: paymentSummary },
      });
      if (!hold) await queueKitchenTicket(tx, approved);
      return approved;
    });
    this.ordersGateway.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async rejectOrder(id: string, staffId?: string) {
    return this.closeOrder(id, OrderStatus.REJECTED, staffId);
  }

  private async closeOrder(
    id: string,
    status: typeof OrderStatus.CANCELLED | typeof OrderStatus.REJECTED,
    staffId?: string,
    expiry?: Prisma.OrderWhereInput,
  ) {
    const updatedOrder = await this.transact(async tx => {
      if (expiry && !(await tx.order.findFirst({ where: { ...expiry, id }, select: { id: true } }))) {
        return;
      }
      const order = await this.findOne(id, tx);
      if (order.status === status) return order;
      if (closedStatuses.includes(order.status) || order.status === OrderStatus.COMPLETED || order.completedAt) {
        throw new BadRequestException('Order is already closed');
      }
      if (order.paymentStatus === PaymentStatus.PAID || order.paymentStatus === PaymentStatus.PARTIAL) {
        throw new BadRequestException('An order with a recorded payment cannot be closed');
      }
      if (status === OrderStatus.REJECTED && order.status !== OrderStatus.PENDING_APPROVAL) {
        throw new BadRequestException('Only pending approval orders can be rejected');
      }

      if (order.checkoutKey) throw new BadRequestException('Use QR Payments to cancel this order');
      await this.releaseStock(tx, order);
      return tx.order.update({
        where: { id },
        data: {
          status,
          staffId,
          ...(expiry && { autoCleared: true, autoClearedAt: new Date() }),
        },
        include: orderDetails,
      });
    });
    if (updatedOrder) this.ordersGateway.emitOrderStatusChanged(updatedOrder);
    return updatedOrder;
  }

  async releaseStock(tx: Prisma.TransactionClient, order: Awaited<ReturnType<OrdersService['findOne']>>) {
    if (order.cookingStartedAt || order.completedAt || order.status === OrderStatus.COOKING ||
      order.status === OrderStatus.COMPLETED || closedStatuses.includes(order.status)) return;

    const restock = new Map<string, { menuItem: typeof order.orderItems[number]['menuItem']; quantity: number }>();
    for (const { menuItem, quantity } of order.orderItems) {
      if (menuItem.category === CATEGORY_CABINET) {
        restock.set(menuItem.id, { menuItem, quantity: (restock.get(menuItem.id)?.quantity ?? 0) + quantity });
      }
    }
    for (const { menuItem, quantity } of restock.values()) {
      await this.adjustStock(tx, menuItem, -quantity);
    }
  }

  async getOrderStats() {
    const now = new Date();
    const today = this.businessDateStart(this.businessDate(now));

    const todayOrders = await this.prisma.order.count({
      where: {
        createdAt: { gte: today },
      },
    });

    const todayRevenue = await this.prisma.order.aggregate({
      where: this.paymentDateFilter(today, now),
      _sum: {
        totalAmount: true,
      },
    });

    const pendingPaymentOrders = await this.prisma.order.count({
      where: {
        paymentStatus: PaymentStatus.PENDING,
        status: { notIn: closedStatuses },
      },
    });

    const activeOrders = await this.prisma.order.count({
      where: {
        status: {
          in: [OrderStatus.WAITING, OrderStatus.COOKING],
        },
      },
    });

    return {
      todayOrders,
      todayRevenue: todayRevenue._sum.totalAmount || 0,
      pendingOrders: pendingPaymentOrders, // Orders with pending payment
      activeOrders,
    };
  }

  async getAllCustomers() {
    // Get unique customers from orders
    const orders = await this.prisma.order.findMany({
      where: { customerPhone: { not: null } },
      select: {
        customerName: true,
        customerPhone: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Group by phone number to get unique customers with their details
    const customersMap = new Map();

    orders.forEach(order => {
      if (!order.customerPhone) return;
      if (!customersMap.has(order.customerPhone)) {
        customersMap.set(order.customerPhone, {
          name: order.customerName,
          phone: order.customerPhone,
          firstOrderDate: order.createdAt,
          lastOrderDate: order.createdAt,
          orderCount: 1,
        });
      } else {
        const customer = customersMap.get(order.customerPhone);
        customer.orderCount += 1;
        if (new Date(order.createdAt) > new Date(customer.lastOrderDate)) {
          customer.lastOrderDate = order.createdAt;
          // Update name if more recent (in case customer changed their name)
          customer.name = order.customerName;
        }
        if (new Date(order.createdAt) < new Date(customer.firstOrderDate)) {
          customer.firstOrderDate = order.createdAt;
        }
      }
    });

    // Calculate total spent for each customer
    const customersWithStats = await Promise.all(
      Array.from(customersMap.values()).map(async (customer) => {
        const totalSpent = await this.prisma.order.aggregate({
          where: {
            customerPhone: customer.phone,
            paymentStatus: PaymentStatus.PAID,
          },
          _sum: {
            totalAmount: true,
          },
        });

        return {
          ...customer,
          totalSpent: totalSpent._sum.totalAmount || 0,
        };
      })
    );

    return customersWithStats.sort((a, b) =>
      new Date(b.lastOrderDate).getTime() - new Date(a.lastOrderDate).getTime()
    );
  }

  async deleteCustomerByPhone(phone: string) {
    const existing = await this.prisma.order.count({
      where: { customerPhone: phone },
    });

    if (existing === 0) {
      throw new NotFoundException(`No customer found with phone ${phone}`);
    }

    const deletedOrders = await this.prisma.order.deleteMany({
      where: { customerPhone: phone, checkoutKey: null },
    });

    return { deletedOrders: deletedOrders.count };
  }

  async exportCustomersCsv() {
    const customers = await this.getAllCustomers();

    const header = ['Name', 'Phone', 'First Order', 'Last Order', 'Total Orders', 'Total Spent'];
    const rows = customers.map((c) => [
      c.name,
      c.phone,
      new Date(c.firstOrderDate).toISOString(),
      new Date(c.lastOrderDate).toISOString(),
      c.orderCount.toString(),
      c.totalSpent.toString(),
    ]);

    const escape = (value: string) => {
      const shouldQuote = value.includes(',') || value.includes('"') || value.includes('\n');
      const escaped = value.replace(/"/g, '""');
      return shouldQuote ? `"${escaped}"` : escaped;
    };

    const csv = [header, ...rows]
      .map((row) => row.map((cell) => escape(cell)).join(','))
      .join('\n');

    return csv;
  }

  async generateOrderNumber(tx: Prisma.TransactionClient, now = new Date()): Promise<string> {
    const prefix = `ORD-${this.businessDate(now).replace(/-/g, '')}-`;
    const dailyOrders = await tx.order.findMany({
      where: { orderNumber: { startsWith: prefix } },
      select: { orderNumber: true },
    });
    const lastSequence = dailyOrders.reduce(
      (max, order) => Math.max(max, Number(order.orderNumber.slice(prefix.length)) || 0),
      0,
    );
    return `${prefix}${String(lastSequence + 1).padStart(3, '0')}`;
  }

  async clearUnpaidOrders() {
    const settings = await this.prisma.settings.findFirst();
    const now = Date.now();
    const normalCutoff = new Date(now - Number(settings?.normalOrderClearHours ?? 1) * 3_600_000);
    const cakeCutoff = new Date(now - (settings?.cakeOrderClearDays ?? 2) * 86_400_000);
    const approvalCutoff = new Date(now - (settings?.autoClearUnapprovedMinutes ?? 30) * 60_000);
    const expiry: Prisma.OrderWhereInput = {
      checkoutKey: null,
      paymentStatus: PaymentStatus.PENDING,
      status: { notIn: [...closedStatuses, OrderStatus.COOKING, OrderStatus.COMPLETED] },
      cookingStartedAt: null,
      completedAt: null,
      autoCleared: false,
      OR: [
        { status: OrderStatus.PENDING_APPROVAL, createdAt: { lt: approvalCutoff } },
        { isCakeOrder: false, createdAt: { lt: normalCutoff } },
        { isCakeOrder: true, downPaymentDueDate: { lt: cakeCutoff } },
      ],
    };
    const expired = await this.prisma.order.findMany({ where: expiry, select: { id: true } });
    for (const order of expired) {
      await this.closeOrder(order.id, OrderStatus.CANCELLED, undefined, expiry);
    }
  }
  async getKitchenStats() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

    // Orders completed today
    const ordersCompletedToday = await this.prisma.order.count({
      where: {
        status: OrderStatus.COMPLETED,
        completedAt: { gte: today },
      },
    });

    // Orders completed this month
    const ordersCompletedThisMonth = await this.prisma.order.count({
      where: {
        status: OrderStatus.COMPLETED,
        completedAt: { gte: thisMonthStart },
      },
    });

    // Orders completed last month
    const ordersCompletedLastMonth = await this.prisma.order.count({
      where: {
        status: OrderStatus.COMPLETED,
        completedAt: {
          gte: lastMonthStart,
          lte: lastMonthEnd,
        },
      },
    });

    // Average cooking time (only for orders with cooking duration)
    const avgCookingTime = await this.prisma.order.aggregate({
      where: {
        status: OrderStatus.COMPLETED,
        cookingDuration: { not: null },
      },
      _avg: {
        cookingDuration: true,
      },
    });

    // Average preparation/waiting time
    const avgWaitingTime = await this.prisma.order.aggregate({
      where: {
        status: OrderStatus.COMPLETED,
        preparationDuration: { not: null },
      },
      _avg: {
        preparationDuration: true,
      },
    });

    return {
      ordersCompletedToday,
      ordersCompletedThisMonth,
      ordersCompletedLastMonth,
      avgCookingTime: Math.round(avgCookingTime._avg.cookingDuration || 0),
      avgWaitingTime: Math.round(avgWaitingTime._avg.preparationDuration || 0),
    };
  }

  async getPosPopularItems() {
    const now = new Date();
    const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const ranked = await this.prisma.orderItem.groupBy({
      by: ['menuItemId'],
      where: {
        order: {
          ...this.paymentDateFilter(since, now),
          status: { notIn: closedStatuses },
        },
        menuItem: { isActive: true, isAvailable: true },
      },
      _sum: { quantity: true },
      orderBy: [{ _sum: { quantity: 'desc' } }, { menuItemId: 'asc' }],
    });
    return ranked.map(item => item.menuItemId);
  }

  async getAnalytics() {
    const now = new Date();
    const today = this.businessDate(now);
    const week = new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10);
    const month = `${today.slice(0, 7)}-01`;
    const periodTotals = (date: string) => this.prisma.order.aggregate({
      where: this.paymentDateFilter(this.businessDateStart(date), now),
      _sum: { totalAmount: true },
      _count: true,
    });
    const [todayTotals, weekTotals, monthTotals] = await Promise.all([
      periodTotals(today), periodTotals(week), periodTotals(month),
    ]);
    const orders = await this.prisma.order.findMany({
      where: {
        paymentStatus: PaymentStatus.PAID,
      },
      select: {
        totalAmount: true,
        table: { select: { tableNumber: true } },
        createdAt: true,
        cookingDuration: true,
      },
    });

    // Total revenue
    const totalRevenue = orders.reduce((sum, order) => sum + Number(order.totalAmount), 0);

    // Average order value
    const avgOrderValue = orders.length > 0 ? totalRevenue / orders.length : 0;

    // Table usage stats
    const tableUsage = new Map<string, number>();
    orders.forEach(order => {
      if (order.table) {
        const tableNumber = order.table.tableNumber;
        tableUsage.set(tableNumber, (tableUsage.get(tableNumber) || 0) + 1);
      }
    });

    const tableUsageArray = Array.from(tableUsage.entries())
      .map(([tableNumber, count]) => ({ tableNumber, count }))
      .sort((a, b) => b.count - a.count);

    // Busiest time of day (hourly distribution)
    const hourlyOrders = new Array(24).fill(0);
    orders.forEach(order => {
      const hour = Number(this.businessClock.formatToParts(order.createdAt).find(part => part.type === 'hour')?.value);
      hourlyOrders[hour]++;
    });

    const busiestHours = hourlyOrders
      .map((count, hour) => ({ hour, count }))
      .filter(h => h.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Average cooking time
    const ordersWithCookingTime = orders.filter(o => o.cookingDuration);
    const avgCookingTime = ordersWithCookingTime.length > 0
      ? ordersWithCookingTime.reduce((sum, o) => sum + (o.cookingDuration || 0), 0) / ordersWithCookingTime.length
      : 0;

    return {
      todayRevenue: Number(todayTotals._sum.totalAmount ?? 0),
      weekRevenue: Number(weekTotals._sum.totalAmount ?? 0),
      monthRevenue: Number(monthTotals._sum.totalAmount ?? 0),
      todayOrders: todayTotals._count,
      weekOrders: weekTotals._count,
      monthOrders: monthTotals._count,
      totalRevenue,
      avgOrderValue,
      totalOrders: orders.length,
      tableUsage: tableUsageArray,
      busiestHours,
      avgCookingTime: Math.round(avgCookingTime),
    };
  }
}

export function kitchenView(order: Prisma.OrderGetPayload<{ include: typeof orderDetails }>) {
  return {
    id: order.id, orderNumber: order.orderNumber, status: order.status, createdAt: order.createdAt, source: order.source, qrOrder: order.source === 'QR',
    kitchenEnteredAt: order.kitchenEnteredAt, cookingStartedAt: order.cookingStartedAt,
    customerName: order.customerName, notes: order.notes, cakeNotes: order.cakeNotes,
    table: order.table && { tableNumber: order.table.tableNumber },
    orderItems: order.orderItems.map(item => {
      const snapshot = item.productSnapshot as { name?: string; category?: string; modifiers?: { label: string }[] } | null;
      return { id: item.id, quantity: item.quantity, sizeLabel: item.sizeLabel, notes: item.notes,
        modifiers: snapshot?.modifiers?.map(option => option.label) ?? [],
        menuItem: { name: snapshot?.name ?? item.menuItem.name, category: snapshot?.category ?? item.menuItem.category } };
    }),
  };
}
