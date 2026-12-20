import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { brandingLogo } from '../kitchen/branding';
import { Prisma } from '@prisma/client';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { checkoutDetails, localeCode, maxProofBytes, ProductSnapshot, rupiah, trackingToken, validateProof } from '../orders/checkout/checkout-policy';
import { CheckoutService, dbNow } from '../orders/checkout/checkout.service';
import { paymentLabels, renderReceipt } from '../orders/checkout/receipt';
import { OrdersGateway } from '../orders/orders.gateway';
import { WhatsAppSendException } from './whatsapp-send.exception';
import { WhatsappService } from './whatsapp.service';
import { asObject } from './whatsapp-inbox-payload';

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const graphId = (value: unknown): value is string => typeof value === 'string' && /^\d{4,32}$/.test(value);
const eventId = (value: unknown): value is string => typeof value === 'string' && /^[\w.+=/-]{1,256}$/.test(value);
const base = () => 'https://graph.facebook.com/' + (process.env.WHATSAPP_API_VERSION || 'v25.0');
const retryAt = (attempt: number) => new Date(Date.now() + 30_000 * 2 ** attempt);
const statuses = ['ACCEPTED', 'DELIVERED', 'READ'];
const clean = (value: string) => value.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();

@Injectable()
export class WhatsappCheckoutService {
  private readonly logger = new Logger(WhatsappCheckoutService.name);

  constructor(private db: PrismaService, private checkout: CheckoutService, private whatsapp: WhatsappService,
    private gateway: OrdersGateway) {}

  async subscription() {
    const sender = await this.whatsapp.getSettings();
    if (!graphId(sender.businessAccountId) || !sender.accessToken) return { status: 'UNCONFIGURED' };
    try {
      const options = { headers: { Authorization: 'Bearer ' + sender.accessToken }, timeout: 10_000, maxRedirects: 0 };
      const [response, appId] = await Promise.all([
        axios.get(`${base()}/${sender.businessAccountId}/subscribed_apps`, { ...options, params: { limit: 100 } }),
        process.env.WHATSAPP_APP_ID || axios.get(`${base()}/app`, { ...options, params: { fields: 'id' } })
          .then(response => response.data?.id, () => undefined),
      ]);
      const ids = list(response.data?.data).map(data => asObject(asObject(data).whatsapp_business_api_data).id);
      return { status: appId ? ids.includes(appId) ? 'SUBSCRIBED' : 'APP_NOT_FOUND' : 'APP_ID_UNAVAILABLE',
        anySubscription: ids.length > 0 };
    } catch { return { status: 'CHECK_FAILED' }; }
  }

  async acceptWebhook(payload: unknown) {
    const root = asObject(payload);
    if (root.object !== 'whatsapp_business_account') return;
    const settings = await this.whatsapp.getSettings();
    if (!settings.enabled || !settings.businessAccountId || !settings.phoneNumberId) return;
    const receiveEvidence = process.env.QR_WHATSAPP_INBOUND_ENABLED === 'true' && (await this.checkout.config()).proofUploadsEnabled;
    for (const rawEntry of list(root.entry)) {
      const entry = asObject(rawEntry);
      if (entry.id !== settings.businessAccountId) continue;
      for (const rawChange of list(entry.changes)) {
        const change = asObject(rawChange);
        const value = asObject(change.value);
        if (change.field !== 'messages' || asObject(value.metadata).phone_number_id !== settings.phoneNumberId) continue;
        for (const status of list(value.statuses)) await this.delivery(asObject(status), settings.businessAccountId, settings.phoneNumberId);
        if (!receiveEvidence) continue;
        for (const rawMessage of list(value.messages)) {
          const message = asObject(rawMessage);
          if (message.type !== 'image' && message.type !== 'document') continue;
          const mediaId = asObject(message[message.type]).id;
          const contextId = asObject(message.context).id;
          if (!eventId(message.id) || !graphId(message.from) || !graphId(mediaId)) continue;
          const sender = '+' + message.from;
          const pending = await this.db.order.findFirst({ where: {
            checkoutKey: { not: null }, checkoutMethod: { not: 'CASH' }, status: 'AWAITING_PAYMENT', customerPhone: sender,
          }, select: { id: true } });
          if (!pending) continue;
          const originalId = eventId(contextId) ? contextId : null;
          await this.db.$transaction(async tx => {
            const saved = await tx.checkoutInbound.createMany({ data: {
              id: message.id as string, sender, mediaId, contextId: originalId,
              businessId: settings.businessAccountId!, phoneNumberId: settings.phoneNumberId!,
            }, skipDuplicates: true });
            if (!saved.count || !originalId) return;
            const original = await tx.checkoutMessage.findFirst({ where: {
              providerId: originalId, kind: 'ORDER', businessId: settings.businessAccountId, phoneNumberId: settings.phoneNumberId,
              order: { customerPhone: sender, status: 'AWAITING_PAYMENT', checkoutMethod: { not: 'CASH' } },
            }, select: { orderId: true } });
            if (!original) return;
            const now = await dbNow(tx);
            await tx.order.updateMany({ where: {
              id: original.orderId, status: 'AWAITING_PAYMENT', expiresAt: { gt: now }, activePaymentUntil: null,
            }, data: { activePaymentUntil: new Date(now.getTime() + 3 * 60_000) } });
          });
        }
      }
    }
  }

  private async delivery(event: Record<string, unknown>, businessId: string, phoneNumberId: string) {
    if (!eventId(event.id) || typeof event.status !== 'string' || !graphId(event.recipient_id)) return;
    const status = { sent: 'ACCEPTED', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' }[event.status];
    if (!status) return;
    const callback = typeof event.biz_opaque_callback_data === 'string'
      ? /^qr:([0-9a-f-]{36})$/.exec(event.biz_opaque_callback_data)?.[1] : undefined;
    const earlier = status === 'FAILED' ? ['PROCESSING', 'UNKNOWN', 'ACCEPTED'] :
      ['PROCESSING', 'UNKNOWN', 'FAILED', ...statuses.slice(0, statuses.indexOf(status))];
    const match = await this.db.checkoutMessage.findFirst({ where: {
      businessId, phoneNumberId, order: { customerPhone: '+' + event.recipient_id }, status: { in: earlier },
      OR: [{ providerId: event.id }, ...(callback ? [{ id: callback, providerId: null }] : [])],
    }, select: { id: true, orderId: true } });
    if (!match) return;
    const updated = await this.db.checkoutMessage.updateMany({ where: { id: match.id, status: { in: earlier } },
      data: { status, providerId: event.id } });
    if (updated.count) this.gateway.emitOrderUpdated({ id: match.orderId });
  }

  @Cron('*/10 * * * * *', { waitForCompletion: true })
  async dispatch() {
    if (process.env.QR_WHATSAPP_APPROVED !== 'true' && process.env.QR_WHATSAPP_INBOUND_ENABLED !== 'true') return;
    if (process.env.QR_WHATSAPP_APPROVED === 'true') {
      await this.db.checkoutMessage.updateMany({
        where: { status: 'PROCESSING', updatedAt: { lt: new Date(Date.now() - 120_000) } }, data: { status: 'UNKNOWN' },
      });
      const jobs = await this.db.checkoutMessage.findMany({ where: { status: 'QUEUED', nextAttempt: { lte: new Date() } },
        take: 8, orderBy: { nextAttempt: 'asc' }, select: { id: true } });
      await Promise.all(jobs.map(job => this.outbound(job.id)));
    }
    if (process.env.QR_WHATSAPP_INBOUND_ENABLED === 'true' && (await this.checkout.config()).proofUploadsEnabled) {
      const jobs = await this.db.checkoutInbound.findMany({ where: { state: 'QUEUED', nextAttempt: { lte: new Date() } },
        take: 8, orderBy: { nextAttempt: 'asc' } });
      await Promise.all(jobs.map(job => this.inbound(job)));
    }
  }

  private async outbound(id: string) {
    const claim = await this.db.checkoutMessage.updateMany({ where: { id, status: 'QUEUED' },
      data: { status: 'PROCESSING', attempts: { increment: 1 } } });
    if (!claim.count) return;
    const job = await this.db.checkoutMessage.findUniqueOrThrow({ where: { id }, include: { order: {
      include: { table: true, orderItems: { include: { menuItem: true } }, payments: { orderBy: { paidAt: 'desc' } } },
    } } });
    const order = job.order;
    let sending = false;
    let status = 'FAILED';
    let providerId: string | undefined;
    try {
      const config = await this.checkout.config();
      const submission = job.kind === 'ORDER';
      const ready = job.kind === 'READY';
      if (!order.customerPhone || order.consentStatus !== 'GRANTED' || (submission
        ? !config.orderMessagesEnabled || order.status !== 'AWAITING_PAYMENT' || (order.expiresAt && order.expiresAt <= new Date())
        : ready ? !config.readyMessagesEnabled || order.status !== 'READY' || order.paymentStatus !== 'PAID'
        : job.kind !== 'RECEIPT' || !config.receiptMessagesEnabled || order.paymentStatus !== 'PAID')) {
        status = 'SKIPPED';
        return;
      }
      const settings = await this.whatsapp.getSettings();
      if (!settings.enabled || !graphId(settings.phoneNumberId) || !graphId(settings.businessAccountId) || !settings.accessToken) {
        throw new ConflictException('WhatsApp is unavailable');
      }
      const locale = localeCode(order.language);
      const suffix = locale === 'id' ? 'Id' : 'En';
      const payment = order.payments.find(row => row.status === 'PAID');
      const method = (order.checkoutMethod ?? payment?.paymentMethod) as keyof typeof paymentLabels;
      const table = order.table?.tableNumber || '-';
      const common = { name: clean(order.customerName), order: order.orderNumber, table,
        total: rupiah(order.totalAmount), method: paymentLabels[method][locale] };
      const headers = { Authorization: 'Bearer ' + settings.accessToken };
      let params: Record<string, string> = common;
      let template = config[`templateReceipt${suffix}`];
      let mediaId: string | undefined;
      if (ready) {
        template = config[`templateReady${suffix}`];
        params = { name: common.name, order: common.order };
      } else if (submission) {
        const details = order.checkoutDetails as unknown as ReturnType<typeof checkoutDetails>;
        const origin = new URL(process.env.TABLE_ORDER_BASE_URL || process.env.FRONTEND_URL || '');
        if (origin.protocol !== 'https:') throw new BadRequestException('An HTTPS tracking origin is required');
        const url = new URL('/order/confirmation', origin);
        url.hash = order.id + '.' + trackingToken(order.id);
        const deadline = new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-GB', {
          dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta',
        }).format(order.expiresAt!) + ' WIB';
        params = { ...common, instructions: clean(details.instructions[method][locale]), deadline };
        if (method === 'BANK_TRANSFER') params = { ...params, bank: details.bankName!, account: details.bankNumber!, holder: details.bankHolder! };
        params = { ...params, page: url.toString() };
        template = config[`template${{ CASH: 'Counter', QRIS: 'Qris', BANK_TRANSFER: 'Transfer' }[method]}${suffix}`];
      } else {
        const business = await this.db.settings.findFirst();
        const logo = await brandingLogo(business?.logoUrl);
        if (!payment) throw new ConflictException('Missing payment');
        const receipt = await renderReceipt({
          businessName: config.receiptBusinessName || business?.businessName || 'Cafe', address: business?.businessAddress,
          businessWhatsApp: business?.businessWhatsApp, logo, accent: config.receiptAccent,
          tray: config[`tray${suffix}`], language: order.language, date: payment.paidAt!,
          receiptNumber: order.receiptNumber!, orderNumber: order.orderNumber, table, customerName: order.customerName,
          cashier: order.cashierName, method, subtotal: String(order.checkoutSubtotal ?? order.totalAmount),
          tax: String(order.checkoutTax ?? 0), service: String(order.checkoutService ?? 0), discount: String(order.checkoutDiscount ?? 0),
          total: String(order.totalAmount), paid: String(payment.amount), change: payment.changeDue?.toString(),
          items: order.orderItems.map(item => {
            const snapshot = (item.productSnapshot as ProductSnapshot | null) ?? { ...item.menuItem, modifiers: [] };
            return { name: (locale === 'id' && snapshot.nameId) || snapshot.name,
              options: [item.sizeLabel, ...snapshot.modifiers.map(option => option.label)].filter((value): value is string => Boolean(value)),
              quantity: item.quantity, unitPrice: String(item.unitPrice), subtotal: String(item.subtotal) };
          }),
        });
        if (receipt.length > maxProofBytes) throw new BadRequestException('Receipt exceeds the WhatsApp image limit');
        const form = new FormData();
        form.set('messaging_product', 'whatsapp');
        form.set('file', new Blob([Uint8Array.from(receipt)], { type: 'image/png' }), 'receipt.png');
        const result = await axios.post(`${base()}/${settings.phoneNumberId}/media`, form,
          { headers, timeout: 20_000, maxRedirects: 0 });
        if (!graphId(result.data?.id)) throw new ConflictException('Receipt upload did not return a media ID');
        mediaId = result.data.id;
      }
      // Recheck right before sending, including when an order is paid while a job is being prepared.
      const current = await this.db.order.findUniqueOrThrow({ where: { id: order.id }, select: { status: true, checkoutMethod: true, customerPhone: true, consentStatus: true } });
      if (current.customerPhone !== order.customerPhone || current.consentStatus !== 'GRANTED' ||
          (ready && current.status !== 'READY') || (submission && (current.status !== 'AWAITING_PAYMENT' || current.checkoutMethod !== order.checkoutMethod))) {
        status = 'SKIPPED';
        return;
      }
      await this.db.checkoutMessage.update({ where: { id }, data: {
        businessId: settings.businessAccountId, phoneNumberId: settings.phoneNumberId,
      } });
      sending = true;
      const result = await this.whatsapp.sendWhatsAppMessage({ type: 'template', to: order.customerPhone,
        phoneNumberId: settings.phoneNumberId, templateName: template, templateLanguageCode: locale === 'id' ? 'id' : 'en_US',
        templateParams: params, templateImageId: mediaId, callbackData: 'qr:' + id,
      });
      providerId = result.providerId;
      status = providerId ? 'ACCEPTED' : 'UNKNOWN';
    } catch (error) {
      const transient = error instanceof WhatsAppSendException ? error.retryable :
        !sending && (axios.isAxiosError(error) || error instanceof ConflictException);
      status = sending && (!(error instanceof BadRequestException) ||
        error instanceof WhatsAppSendException && error.uncertain) ? 'UNKNOWN' :
        transient && job.attempts < 4 ? 'QUEUED' : 'FAILED';
    } finally {
      await this.db.checkoutMessage.updateMany({ where: { id, status: 'PROCESSING' }, data: {
        status, providerId, ...(status === 'QUEUED' && { nextAttempt: retryAt(job.attempts) }),
      } });
      this.gateway.emitOrderUpdated({ id: order.id });
    }
  }

  private async inbound(job: Prisma.CheckoutInboundGetPayload<Record<string, never>>) {
    const claim = await this.db.checkoutInbound.updateMany({
      where: { id: job.id, state: 'QUEUED', nextAttempt: { lte: new Date() } },
      data: { nextAttempt: new Date(Date.now() + 90_000), attempts: { increment: 1 } },
    });
    if (!claim.count) return;
    let state = 'DONE';
    try {
      const settings = await this.whatsapp.getSettings();
      if (!settings.enabled || settings.businessAccountId !== job.businessId ||
        settings.phoneNumberId !== job.phoneNumberId || !settings.accessToken) throw new BadRequestException('Sender changed');
      const headers = { Authorization: 'Bearer ' + settings.accessToken };
      const result = await axios.get(`${base()}/${job.mediaId}`, { headers, maxRedirects: 0, timeout: 12_000,
        params: { phone_number_id: job.phoneNumberId } });
      const { url, mime_type, file_size } = result.data;
      const location = new URL(url);
      if (location.protocol !== 'https:' || location.username || location.password || location.port ||
        !['lookaside.fbsbx.com', 'lookaside.facebook.com'].includes(location.hostname) || Number(file_size) > maxProofBytes) {
        throw new BadRequestException('Invalid Meta media URL or size');
      }
      const downloaded = await axios.get(location.toString(), { headers, maxRedirects: 0, timeout: 20_000,
        maxContentLength: maxProofBytes, responseType: 'arraybuffer' });
      const file = await validateProof(Buffer.from(downloaded.data), mime_type);
      const reference = job.contextId ? await this.db.checkoutMessage.findFirst({
        where: { providerId: job.contextId, kind: 'ORDER', businessId: job.businessId, phoneNumberId: job.phoneNumberId,
          order: { customerPhone: job.sender, status: 'AWAITING_PAYMENT', checkoutMethod: { not: 'CASH' } } },
        select: { orderId: true },
      }) : null;
      const proof = { ...file, source: 'WHATSAPP', providerId: job.id, sender: job.sender };
      try { await this.checkout.addProof(reference?.orderId ?? null, proof); }
      catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        await this.checkout.addProof(null, proof);
      }
    } catch (error) {
      state = error instanceof BadRequestException || job.attempts >= 3 ? 'FAILED' : 'QUEUED';
      if (state === 'FAILED') this.logger.warn('A WhatsApp payment proof could not be processed');
    }
    await this.db.checkoutInbound.update({ where: { id: job.id }, data: { state, nextAttempt: retryAt(job.attempts) } });
  }

  async resend(id: string, actorId: string) {
    if (process.env.QR_WHATSAPP_APPROVED !== 'true') throw new ConflictException('WhatsApp receipt delivery is disabled');
    await this.db.$transaction(async tx => {
      const config = await this.checkout.config(tx);
      if (!config.receiptMessagesEnabled) throw new ConflictException('WhatsApp receipt delivery is disabled');
      const found = await tx.checkoutMessage.findFirst({
        where: { orderId: id, kind: 'RECEIPT', status: { in: ['FAILED', 'SKIPPED', ...statuses] },
          updatedAt: { lt: new Date(Date.now() - 60_000) },
          order: { paymentStatus: 'PAID', consentStatus: 'GRANTED', customerPhone: { not: null } } },
      });
      if (!found) throw new ConflictException('No eligible receipt is available to resend');
      const claimed = await tx.checkoutMessage.updateMany({ where: { id: found.id, updatedAt: found.updatedAt },
        data: { status: 'QUEUED', providerId: null, attempts: 0, nextAttempt: new Date() } });
      if (!claimed.count) throw new ConflictException('Receipt already queued');
      await tx.checkoutEvent.create({ data: { orderId: id, actorId, action: 'RECEIPT_RESEND_REQUESTED' } });
    });
    this.gateway.emitOrderUpdated({ id });
    return { queued: true };
  }
}
