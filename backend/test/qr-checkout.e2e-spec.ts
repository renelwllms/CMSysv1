import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import axios from 'axios';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { CheckoutService } from '../src/orders/checkout/checkout.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { WhatsappCheckoutService } from '../src/whatsapp/whatsapp-checkout.service';
import { WhatsappService } from '../src/whatsapp/whatsapp.service';

const database = process.env.QR_CHECKOUT_TEST_DATABASE_URL;
const run = database ? describe : describe.skip;
const signatureSecret = 'local-qr-webhook-fixture';

run('Octopus Cafe QR checkout using isolated PostgreSQL', () => {
  let app: INestApplication;
  let db: PrismaClient;
  let checkout: CheckoutService;
  let worker: WhatsappCheckoutService;
  let settingsId: string;
  let cashierId: string;
  let tableId: string;
  let menuItemId: string;
  let logoId: string;
  let qris: Buffer;
  const fixtures = randomUUID().slice(0, 8);
  const sender = { enabled: true, businessAccountId: '1111111111', phoneNumberId: '2222222222', accessToken: 'fixture-only' };
  const phone = '+6281212345678';
  const cashier = 'staff';
  const admin = 'admin';
  const users = { staff: 'STAFF', admin: 'ADMIN', kitchen: 'KITCHEN' };
  const endpoint = () => request(app.getHttpServer());
  const payload = (paymentMethod = 'CASH', other: Record<string, unknown> = {}) => ({
    tableId, customerName: 'Fixture customer', paymentMethod, submissionId: randomUUID(),
    expectedTotal: 23000, items: [{ menuItemId, quantity: 1, sizeLabel: 'Large', modifiers: ['Oat milk'], notes: 'Less ice' }],
    ...other,
  });
  const submit = async (paymentMethod?: string, other?: Record<string, unknown>) =>
    (await endpoint().post('/api/checkout/orders').send(payload(paymentMethod, other)).expect(201)).body;
  const auth = (order: { token: string }) => 'Bearer ' + order.token;
  const track = (order: { id: string; token: string }) => endpoint().get('/api/checkout/orders/' + order.id).set('Authorization', auth(order));
  const staff = (role = cashier) => ({ 'x-test-role': role });
  const pay = (id: string, paymentMethod = 'CASH', other: Record<string, unknown> = {}) =>
    endpoint().patch(`/api/checkout/cashier/orders/${id}/pay`).set(staff()).send({
      paymentMethod, amount: 23000, ...(paymentMethod === 'CASH' && { cashTendered: 25000 }), ...other,
    });
  const proof = (order: { id: string; token: string }, content = qris) =>
    endpoint().post(`/api/checkout/orders/${order.id}/proofs`).set('Authorization', auth(order))
      .attach('proof', content, { filename: 'proof.png', contentType: 'image/png' });
  const proofPast = (id: string) => db.order.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 10000) } });

  beforeAll(async () => {
    if (!database?.includes('/brewpoint_qr_test?')) throw new Error('QR tests require the disposable brewpoint_qr_test database');
    process.env.JWT_SECRET = 'qr-test-only-secret';
    process.env.WHATSAPP_APP_SECRET = signatureSecret;
    process.env.QR_WHATSAPP_APPROVED = 'false';
    process.env.QR_WHATSAPP_INBOUND_ENABLED = 'false';
    process.env.FRONTEND_URL = 'https://fixture.invalid';
    process.env.TABLE_ORDER_BASE_URL = 'https://fixture.invalid';
    db = new PrismaClient({ datasourceUrl: database });
    const session = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: context => {
        const req = context.switchToHttp().getRequest();
        const role = users[req.headers['x-test-role']];
        if (!role) return false;
        req.user = { id: cashierId, role };
        return true;
      } }).compile();
    app = session.createNestApplication({ rawBody: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.init();
    checkout = app.get(CheckoutService);
    await checkout.config();
    worker = app.get(WhatsappCheckoutService);
    cashierId = (await db.user.create({ data: { email: fixtures + '@fixture.invalid', fullName: 'Fixture cashier', password: 'fixture' } })).id;
    tableId = (await db.table.create({ data: { tableNumber: fixtures } })).id;
    menuItemId = (await db.menuItem.create({ data: {
      name: 'Fixture tea', nameId: 'Teh Uji', price: 18000, sizes: [{ label: 'Large', price: 18000 }],
      modifiers: [{ label: 'Oat milk', price: 2000 }], category: 'DRINKS',
    } })).id;
    settingsId = (await db.settings.create({ data: { businessName: 'Octopus Cafe Fixture', taxRate: 10, serviceChargeRate: 5,
      bankName: 'Fixture Bank', bankAccountNumber: '0000', bankAccountHolder: 'Cafe fixture' } })).id;
    qris = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'purple' } }).png().toBuffer();
    logoId = (await db.checkoutQrisAsset.create({ data: { png: Uint8Array.from(qris) } })).id;
    await db.checkoutSettings.update({ where: { id: 1 }, data: {
      enabled: true, qrisEnabled: true, transferEnabled: true, qrisAssetId: logoId,
      orderMessagesEnabled: false, receiptMessagesEnabled: false,
    } });
  });

  afterAll(async () => {
    if (settingsId) await db.checkoutSettings.update({ where: { id: 1 }, data: { enabled: false,
      orderMessagesEnabled: false, receiptMessagesEnabled: false } });
    await app?.close();
    await db?.$disconnect();
    jest.restoreAllMocks();
  });

  it('accepts no phone, defaults to Indonesian and keeps other orders private', async () => {
    await endpoint().post('/api/checkout/orders').send(payload('CASH', { customerName: '  ' })).expect(400);
    await endpoint().post('/api/checkout/orders').send(payload('CASH', { expectedTotal: 20000 })).expect(409);
    await endpoint().post('/api/checkout/orders').send(payload('CASH', { customerPhone: 'banana' })).expect(400);
    await endpoint().post('/api/checkout/orders').send(payload('CASH', { items: [{ menuItemId, quantity: 99_999 }] })).expect(400);
    const quote = await endpoint().post('/api/checkout/quote').send({ paymentMethod: 'CASH', items: payload().items }).expect(201);
    expect(quote.body).toEqual({ total: '23000', subtotal: '20000', tax: '2000', service: '1000' });
    const first = await submit();
    const another = await submit();
    expect(first.id).not.toBe(another.id);
    expect(first.orderNumber).not.toBe(another.orderNumber);
    await endpoint().get('/api/checkout/orders/' + another.id).set('Authorization', auth(first)).expect(404);
    await endpoint().get('/api/orders/number/' + another.orderNumber).expect(403);
    const order = await track(first).expect(200);
    expect(order.body).toMatchObject({ orderMessageStatus: 'SKIPPED', language: 'INDONESIAN', status: 'AWAITING_PAYMENT', total: '23000',
      tableNumber: fixtures, items: [{ name: 'Fixture tea', nameId: 'Teh Uji', modifiers: [{ label: 'Oat milk', price: 2000 }] }] });
    expect(order.body).not.toHaveProperty('receiptNumber');
    expect(order.body).not.toHaveProperty('customerPhone');
    const stored = await db.order.findUniqueOrThrow({ where: { id: first.id } });
    expect(stored).toMatchObject({ customerPhone: null, consentStatus: 'NO_NUMBER', consentVersion: 'octopus-transactional-v2' });
    expect(stored.expiresAt!.getTime() - stored.createdAt.getTime()).toBe(30 * 60_000);
    const kitchen = await endpoint().get('/api/orders/kitchen').set(staff('kitchen')).expect(200);
    expect(kitchen.body.some(order => order.id === first.id)).toBe(false);
  });

  it('deduplicates concurrent submissions and freezes prices and product names', async () => {
    const body = payload('CASH', { customerPhone: '0812 1234 5678', consent: false, language: 'ENGLISH' });
    const results = await Promise.all([endpoint().post('/api/checkout/orders').send(body), endpoint().post('/api/checkout/orders').send(body)]);
    expect(results.map(result => result.status)).toEqual([201, 201]);
    const order = results[0].body;
    expect(results[1].body).toEqual(order);
    await endpoint().post('/api/checkout/orders').send({ ...body, customerName: 'Different customer' }).expect(409);
    const stored = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(stored).toMatchObject({ consentStatus: 'DECLINED', customerPhone: phone, language: 'ENGLISH' });
    expect(stored.consentAt).toBeTruthy();
    await db.menuItem.update({ where: { id: menuItemId }, data: { name: 'New tea name' } });
    expect((await track(order)).body.items[0].name).toBe('Fixture tea');
    await db.menuItem.update({ where: { id: menuItemId }, data: { name: 'Fixture tea' } });
  });

  it('records cash once and releases one privacy-safe kitchen ticket with sequential actions', async () => {
    const order = await submit();
    await pay(order.id, 'CASH', { amount: 22000 }).expect(400);
    await pay(order.id, 'CASH', { cashTendered: 10000 }).expect(400);
    await endpoint().patch('/api/orders/' + order.id + '/mark-paid').set(staff()).send({ paymentMethod: 'CASH' }).expect(400);
    const result = await Promise.all([pay(order.id), pay(order.id)]);
    expect(result.map(row => row.status)).toEqual([200, 200]);
    expect(result[0].body.receiptNumber).toEqual(result[1].body.receiptNumber);
    const payments = await db.payment.findMany({ where: { orderId: order.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0].cashierId).toBe(cashierId);
    expect(Number(payments[0].changeDue)).toBe(2000);
    const queue = await endpoint().get('/api/orders/kitchen').set(staff('kitchen')).expect(200);
    const tickets = queue.body.filter(ticket => ticket.id === order.id);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].source).toBe('QR');
    expect(tickets[0]).not.toHaveProperty('customerPhone');
    expect(tickets[0]).not.toHaveProperty('payments');
    await endpoint().patch('/api/orders/' + order.id + '/status').set(staff('kitchen')).send({ status: 'COMPLETED' }).expect(400);
    for (const status of ['COOKING', 'READY', 'COMPLETED']) {
      await endpoint().patch('/api/orders/' + order.id + '/status').set(staff('kitchen')).send({ status }).expect(200);
      expect((await track(order).expect(200)).body.status).toBe(status);
    }
    expect(await db.checkoutMessage.findUnique({ where: { orderId_kind: { orderId: order.id, kind: 'RECEIPT' } } }))
      .toMatchObject({ status: 'SKIPPED' });
  });

  it('uses official QRIS and settings bank details and verifies private uploads manually', async () => {
    const transfer = await submit('BANK_TRANSFER');
    const bank = await track(transfer).expect(200);
    expect(bank.body.bank).toMatchObject({ name: 'Fixture Bank', number: '0000', holder: 'Cafe fixture' });
    const order = await submit('QRIS');
    expect((await track(order)).body.qrisAssetId).toBe(logoId);
    await endpoint().get('/api/checkout/asset/' + logoId + '?download=1').expect(200);
    await proof(order, Buffer.from('not an image')).expect(400);
    const uploaded = await proof(order).expect(201);
    await proof(order).expect(201);
    expect(await db.checkoutProof.count({ where: { orderId: order.id } })).toBe(1);
    await endpoint().get('/api/checkout/cashier/proofs/' + uploaded.body.id).expect(403);
    await endpoint().get('/api/checkout/cashier/proofs/' + uploaded.body.id).set(staff('kitchen')).expect(403);
    await endpoint().get('/api/checkout/cashier/proofs/' + uploaded.body.id).set(staff()).expect(200);
    await proofPast(order.id);
    await checkout.expire();
    expect((await track(order)).body).toMatchObject({ underReview: true, paymentStatus: 'PENDING' });
    await pay(order.id, 'QRIS').expect(200);
    await proof(transfer).expect(201);
    await endpoint().patch('/api/checkout/cashier/orders/' + transfer.id + '/reject').set(staff())
      .send({ reason: 'Amount did not reach the merchant account' }).expect(200);
    expect((await track(transfer)).body.proofRejection).toContain('merchant');
    await pay(transfer.id, 'BANK_TRANSFER').expect(200);
  });

  it('expires unpaid orders, preserves active transactions, and serializes payment and expiry', async () => {
    const order = await submit();
    const active = await submit();
    await proofPast(order.id);
    await proofPast(active.id);
    await db.order.update({ where: { id: active.id }, data: { activePaymentUntil: new Date(Date.now() + 120000) } });
    await checkout.expire();
    expect((await track(order)).body.status).toBe('EXPIRED');
    expect((await track(active)).body.status).toBe('AWAITING_PAYMENT');
    await pay(order.id).expect(409);
    const racing = await submit();
    const results = await Promise.all([pay(racing.id), db.order.update({ where: { id: racing.id }, data: {
      expiresAt: new Date(Date.now() - 10_000),
    } }).then(() => checkout.expire())]);
    expect([200, 409]).toContain(results[0].status);
    const final = await db.order.findUniqueOrThrow({ where: { id: racing.id }, include: { payments: true } });
    expect(['PAID', 'EXPIRED']).toContain(final.status);
    expect(final.payments.length).toBe(final.status === 'PAID' ? 1 : 0);
  });

  it('deduplicates signed WhatsApp evidence, uses reply context, and offers matches for ambiguous media', async () => {
    process.env.QR_WHATSAPP_INBOUND_ENABLED = 'true';
    const getSettings = jest.spyOn(app.get(WhatsappService), 'getSettings').mockResolvedValue({ ...sender, id: (await db.whatsAppSettings.create({
      data: { enabled: false },
    })).id } as never);
    const get = jest.spyOn(axios, 'get').mockImplementation(async url => url.startsWith('https://graph.facebook.com')
      ? { data: { url: 'https://lookaside.fbsbx.com/fixture', mime_type: 'image/png', file_size: qris.length } }
      : { data: qris });
    try {
      const first = await submit('QRIS', { customerPhone: phone, consent: true });
      const second = await submit('BANK_TRANSFER', { customerPhone: phone, consent: true });
      const sentId = 'wamid.' + randomUUID();
      await db.checkoutMessage.update({ where: { orderId_kind: { orderId: second.id, kind: 'ORDER' } },
        data: { providerId: sentId, businessId: sender.businessAccountId, phoneNumberId: sender.phoneNumberId, status: 'ACCEPTED' } });
      const event = (context?: string) => {
        const id = 'wamid.' + randomUUID();
        const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: sender.businessAccountId, changes: [
          { field: 'messages', value: { metadata: { phone_number_id: sender.phoneNumberId }, messages: [{
            id, timestamp: String(Math.floor(Date.now() / 1000)), from: phone.slice(1), type: 'image',
            image: { id: '3333333' }, ...(context && { context: { id: context } }),
          }] } },
        ] }] });
        const signature = 'sha256=' + createHmac('sha256', signatureSecret).update(body).digest('hex');
        return { id, post: (valid = true) => endpoint().post('/api/webhooks/whatsapp').type('json')
          .set('x-hub-signature-256', valid ? signature : 'invalid').send(body) };
      };
      const matched = event(sentId);
      await matched.post(false).expect(403);
      await matched.post().expect(200);
      await matched.post().expect(200);
      await proofPast(second.id);
      await checkout.expire();
      expect((await track(second)).body.status).toBe('AWAITING_PAYMENT');
      const unknown = event();
      await unknown.post().expect(200);
      await worker.dispatch();
      expect(await db.checkoutProof.findUnique({ where: { providerId: matched.id } })).toMatchObject({ orderId: second.id, status: 'PENDING' });
      const unattached = await db.checkoutProof.findUniqueOrThrow({ where: { providerId: unknown.id } });
      expect(unattached.orderId).toBeNull();
      await endpoint().patch('/api/checkout/cashier/proofs/' + unattached.id + '/assign').set(staff()).send({ orderId: first.id }).expect(200);
      expect((await track(first)).body.underReview).toBe(true);
      expect((await track(second)).body.paymentStatus).toBe('PENDING');
    } finally { get.mockRestore(); getSettings.mockRestore(); process.env.QR_WHATSAPP_INBOUND_ENABLED = 'false'; }
  });

  it('sends one submitted template and one image receipt per eligible order, and isolates failures', async () => {
    process.env.QR_WHATSAPP_APPROVED = 'true';
    const service = app.get(WhatsappService);
    const getSettings = jest.spyOn(service, 'getSettings').mockResolvedValue(sender as never);
    const providerRequests: Record<string, unknown>[] = [];
    const media = jest.spyOn(axios, 'post').mockImplementation(async (url, body) => {
      if (url.endsWith('/media')) return { status: 200, data: { id: '4444444444' } };
      expect(url).toMatch(/\/messages$/);
      providerRequests.push(body as Record<string, unknown>);
      return { status: 200, data: { messages: [{ id: 'wamid.' + randomUUID() }] } };
    });
    const send = jest.spyOn(service, 'sendWhatsAppMessage');
    await db.checkoutSettings.update({ where: { id: 1 }, data: { orderMessagesEnabled: true, receiptMessagesEnabled: true } });
    try {
      const order = await submit('CASH', { customerPhone: phone, consent: true });
      expect((await track(order)).body.orderMessageStatus).toBe('QUEUED');
      await worker.dispatch();
      expect((await track(order)).body.orderMessageStatus).toBe('ACCEPTED');
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        type: 'template', templateName: 'octopus_order_counter', templateLanguageCode: 'id',
      }));
      await pay(order.id).expect(200);
      await worker.dispatch();
      await worker.dispatch();
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'template', templateName: 'octopus_payment_receipt', templateImageId: '4444444444' }));
      expect(providerRequests).toHaveLength(2);
      expect(providerRequests[1]).toMatchObject({
        type: 'template',
        template: { name: 'octopus_payment_receipt', language: { code: 'en_US' }, components: [
          { type: 'header', parameters: [{ type: 'image', image: { id: '4444444444' } }] },
          { type: 'body', parameters: [
            ...Array.from({ length: 4 }, () => expect.objectContaining({ type: 'text' })),
            { type: 'text', text: 'Pay at Counter' },
          ] },
        ] },
      });
      await db.checkoutSettings.update({ where: { id: 1 }, data: { readyMessagesEnabled: true } });
      const walkIn = await endpoint().post('/api/orders/pos/walk-in').set(staff()).send({
        customerPhone: phone, consent: true, language: 'ENGLISH', items: [{ menuItemId, quantity: 1 }],
      }).expect(201);
      expect(walkIn.body).toMatchObject({ source: 'CASHIER', status: 'PENDING' });
      const path = '/api/orders/' + walkIn.body.id;
      for (let i = 0; i < 2; i++) {
        await endpoint().patch(path + '/mark-paid').set(staff()).send({ paymentMethod: 'CASH' }).expect(200);
      }
      await worker.dispatch();
      expect(send).toHaveBeenCalledTimes(3);
      expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ templateName: 'octopus_payment_receipt', templateImageId: '4444444444' }));
      for (const id of [walkIn.body.id, order.id]) {
        for (const status of ['COOKING', 'READY', 'READY']) {
          await endpoint().patch('/api/orders/' + id + '/status').set(staff('kitchen')).send({ status }).expect(200);
        }
        await worker.dispatch();
        expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ templateName: 'octopus_order_ready' }));
      }
      expect(send).toHaveBeenCalledTimes(5);
      const outage = await submit('CASH', { customerPhone: phone, consent: true });
      await pay(outage.id).expect(200);
      send.mockRejectedValueOnce(new Error('Simulated transport failure'));
      await worker.dispatch();
      const jobs = await db.checkoutMessage.findMany({ where: { orderId: outage.id } });
      expect(jobs).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'ORDER', status: 'SKIPPED' }),
        expect.objectContaining({ kind: 'RECEIPT', status: 'UNKNOWN' })]));
      expect((await track(outage)).body.paymentStatus).toBe('PAID');
    } finally {
      await db.checkoutSettings.update({ where: { id: 1 }, data: { orderMessagesEnabled: false, receiptMessagesEnabled: false } });
      getSettings.mockRestore(); media.mockRestore(); send.mockRestore(); process.env.QR_WHATSAPP_APPROVED = 'false';
    }
  });

  it('retains the cake deposit path and restricts settings to administrators', async () => {
    await endpoint().patch('/api/checkout/admin/settings').set(staff()).send({ expiryMinutes: 10 }).expect(403);
    await endpoint().patch('/api/checkout/admin/settings').set(staff(admin)).send({ receiptMessagesEnabled: true }).expect(400);
    const cake = await db.menuItem.create({ data: { name: 'Fixture cake', category: 'CAKES', price: 100000 } });
    const response = await endpoint().post('/api/orders').send({ customerName: 'Cake preorder', customerPhone: phone,
      language: 'INDONESIAN', items: [{ menuItemId: cake.id, quantity: 1 }] }).expect(201);
    expect(response.body).toMatchObject({ isCakeOrder: true, downPaymentAmount: '50000', expiresAt: null });
    const order = await db.order.findUniqueOrThrow({ where: { id: response.body.id } });
    await db.order.update({ where: { id: order.id }, data: { paymentStatus: 'PARTIAL', payments: { create: {
      amount: 50000, paymentMethod: 'CASH', status: 'PARTIAL',
    } } } });
    await checkout.expire();
    await endpoint().patch('/api/orders/' + order.id + '/mark-paid').set(staff()).send({ paymentMethod: 'CASH' }).expect(200);
    expect(await db.payment.count({ where: { orderId: order.id } })).toBe(2);
    expect(settingsId).toBeTruthy();
  });
});
