import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import sharp from 'sharp';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { totpAt } from '../src/auth/totp';
import { ContactController } from '../src/contact/contact.controller';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.POS_INTEGRATION_DATABASE_URL;
const password = 'Private fixture password';

(databaseUrl ? describe : describe.skip)('Live café rollout with an isolated database', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const originalDirectory = process.cwd();

  beforeAll(async () => {
    Object.assign(process.env, {
      JWT_SECRET: 'local-fixture-jwt-secret',
      AUTH_MFA_ENCRYPTION_KEY: 'a1'.repeat(32),
      TURNSTILE_HOSTNAME: 'cms.edgepoint.co.nz',
      TURNSTILE_SECRET_KEY: 'local-fixture-turnstile-secret',
      RESEND_API_KEY: 'local-fixture-mail-key',
      CONTACT_MAIL_FROM: 'BrewPoint <fixture@example.invalid>',
      TABLE_ORDER_BASE_URL: 'https://cms.edgepoint.co.nz',
    });
    prisma = new PrismaClient({ datasourceUrl: databaseUrl });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(prisma).compile();
    const instance = module.createNestApplication<NestExpressApplication>();
    instance.set('trust proxy', ['loopback']);
    instance.use(cookieParser());
    instance.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    instance.setGlobalPrefix('api');
    app = await instance.init();
    process.chdir(mkdtempSync(join(tmpdir(), 'brewpoint-cafe-qr-')));
  });

  afterAll(async () => {
    process.chdir(originalDirectory);
    await app?.close();
    await prisma?.$disconnect();
  });

  it('separates password, factor and browser trust, and revokes named and legacy sessions', async () => {
    const now = jest.spyOn(Date, 'now');
    const email = 'live-cafe-admin@example.invalid';
    const owner = await prisma.user.create({
      data: { email, password: await bcrypt.hash(password, 4), fullName: 'Fixture admin', role: 'ADMIN' },
    });
    await prisma.user.create({
      data: { email: 'demo-admin@cafe.com', password: await bcrypt.hash(password, 4), fullName: 'Fixture demo', role: 'ADMIN', isDemo: true },
    });
    const staff = request.agent(app.getHttpServer());
    try {
      const challenge = await staff.post('/api/auth/login').send({ email, password }).expect(201);
      expect(challenge.body.challenge.type).toBe('setup');
      await staff.get('/api/auth/me').expect(401);
      const code = totpAt(challenge.body.challenge.secret, BigInt(Math.floor(Date.now() / 30_000)));
      const setup = await staff.post('/api/auth/verify').send({ code, remember: true }).expect(201);
      expect(setup.body.recoveryCodes).toHaveLength(10);
      const trust = await prisma.authGrant.findFirstOrThrow({ where: { userId: owner.id, kind: 'browser' } });
      expect(Math.round((trust.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(30);
      await staff.get('/api/auth/me').expect(200);
      await staff.post('/api/auth/logout').expect(201);
      await staff.get('/api/auth/me').expect(401);
      await staff.post('/api/auth/login').send({ email, password: 'incorrect password' }).expect(401);
      const trusted = await staff.post('/api/auth/login').send({ email, password }).expect(201);
      expect(trusted.body.user.email).toBe(email);

      await staff.post('/api/auth/factor/revoke-browsers').expect(403);
      now.mockReturnValue(Date.now() + 30_000);
      const fresh = totpAt(challenge.body.challenge.secret, BigInt(Math.floor(Date.now() / 30_000)));
      await staff.post('/api/auth/factor/fresh').send({ code: fresh }).expect(201);
      await staff.post('/api/auth/factor/revoke-browsers').expect(201);
      expect(await prisma.authGrant.count({ where: { userId: owner.id, kind: 'browser' } })).toBe(0);

      await staff.post('/api/auth/logout').expect(201);
      const again = await staff.post('/api/auth/login').send({ email, password }).expect(201);
      expect(again.body.challenge.type).toBe('verify');
      await staff.post('/api/auth/verify').send({ code: fresh }).expect(401);
      await staff.post('/api/auth/verify').send({ code: setup.body.recoveryCodes[0] }).expect(201);
      await staff.post('/api/auth/logout').expect(201);
      await staff.post('/api/auth/login').send({ email, password }).expect(201);
      await staff.post('/api/auth/verify').send({ code: setup.body.recoveryCodes[0] }).expect(401);
      await staff.post('/api/auth/login').send({ email: 'demo-admin@cafe.com', password }).expect(401);
    } finally {
      now.mockRestore();
    }
  });

  it('generates verified production table QRs, keeps guest contact required, and prints a kitchen arrival once', async () => {
    const email = 'live-cafe-kitchen-admin@example.invalid';
    await prisma.user.create({
      data: { email, password: await bcrypt.hash(password, 4), fullName: 'Kitchen fixture admin', role: 'ADMIN' },
    });
    const admin = request.agent(app.getHttpServer());
    const setup = await admin.post('/api/auth/login').send({ email, password }).expect(201);
    const code = totpAt(setup.body.challenge.secret, BigInt(Math.floor(Date.now() / 30_000)));
    await admin.post('/api/auth/verify').send({ code }).expect(201);
    const table = await prisma.table.create({ data: { tableNumber: 'Test table 88' } });
    const menuItem = await prisma.menuItem.create({ data: { name: 'Fixture tea', price: 4, category: 'DRINKS' } });
    const stationSetup = await admin.post('/api/kitchen-stations/admin').send({ name: 'Fixture display' }).expect(201);
    const kiosk = request.agent(app.getHttpServer());
    await kiosk.post('/api/kitchen-stations/pair').send({ code: stationSetup.body.code }).expect(201);
    await kiosk.post('/api/kitchen-stations/pair').send({ code: stationSetup.body.code }).expect(401);
    const station = await kiosk.get('/api/kitchen-stations/session').expect(200);
    await kiosk.get('/api/orders').expect(401);

    const qr = await admin.post('/api/tables/regenerate-active-qr').expect(201);
    expect(qr.body).toEqual(expect.arrayContaining([expect.objectContaining({
      tableNumber: table.tableNumber, orderUrl: `https://cms.edgepoint.co.nz/order?table=${table.id}`,
      image: expect.stringMatching(/^data:image\/png;base64,/),
    })]));
    await admin.get(`/api/tables/${table.id}/qr-code`).expect(200);

    const payload = { items: [{ menuItemId: menuItem.id, quantity: 1 }], language: 'ENGLISH' };
    await kiosk.post('/api/orders').send(payload).expect(400);
    await kiosk.post('/api/orders/pos/walk-in').send(payload).expect(401);
    await admin.post('/api/orders/pos/walk-in').send({ ...payload, customerPhone: 'words' }).expect(400);

    const off = await admin.post('/api/orders/pos/walk-in').send(payload).expect(201);
    expect(off.body.customerPhone).toBeNull();
    expect(await prisma.kitchenPrintJob.count({ where: { orderId: off.body.id } })).toBe(0);
    await admin.post('/api/kitchen-print/settings').send({ enabled: true, physicalTestConfirmed: true }).expect(409);
    const provision = await admin.post('/api/kitchen-print/settings/provision').expect(201);
    const agent = request(app.getHttpServer());
    const credential = `Bearer ${provision.body.credential}`;
    const claim = () => agent.post('/api/kitchen-print/agent/claim').set('Authorization', credential).send({});
    const finish = (job: { id: string; claimToken: string }, result = 'PRINTED') =>
      agent.post(`/api/kitchen-print/agent/finish/${job.id}`).set('Authorization', credential)
        .send({ claimToken: job.claimToken, result });

    await admin.post('/api/kitchen-print/settings/test').expect(201);
    const test = await claim().expect(201);
    await finish(test.body.job).expect(201);
    await admin.post('/api/kitchen-print/settings').send({ enabled: true, physicalTestConfirmed: true }).expect(201);
    const guest = await request(app.getHttpServer()).post('/api/orders').send({
      ...payload, tableId: table.id, customerName: 'QR guest', customerPhone: '+64 21 001 0001',
    }).expect(201);
    const queue = await kiosk.get('/api/kitchen-stations/queue').expect(200);
    const ticket = queue.body.find((item: { id: string }) => item.id === guest.body.id);
    expect(ticket).not.toHaveProperty('customerPhone');
    expect(ticket).not.toHaveProperty('paymentStatus');
    await kiosk.get('/api/kitchen-stations/queue').expect(200);
    await kiosk.patch(`/api/kitchen-stations/orders/${guest.body.id}`).send({ status: 'COMPLETED' }).expect(400);
    await kiosk.patch(`/api/kitchen-stations/orders/${guest.body.id}`).send({ status: 'COOKING' }).expect(200);
    await kiosk.patch(`/api/kitchen-stations/orders/${guest.body.id}`).send({ status: 'COOKING' }).expect(200);
    expect(await prisma.kitchenPrintJob.count({ where: { orderId: guest.body.id, kind: 'ORIGINAL' } })).toBe(1);
    const claims = await Promise.all([claim().expect(201), claim().expect(201)]);
    const successful = claims.filter(response => response.body.job);
    expect(successful).toHaveLength(1);
    const job = successful[0].body.job;
    expect(job.ticket).toContain('Fixture tea');
    expect(job.ticket).not.toContain('QR guest');
    await finish(job, 'RETRY').expect(201);
    await prisma.kitchenPrintJob.update({ where: { id: job.id }, data: { availableAt: new Date(0) } });
    const retry = await claim().expect(201);
    expect(retry.body.job.id).toBe(job.id);
    await finish(retry.body.job).expect(201);
    await finish(retry.body.job).expect(201);
    await admin.post('/api/kitchen-print/settings/reprint').send({ orderNumber: guest.body.orderNumber }).expect(201);
    await admin.post('/api/kitchen-print/settings').send({ enabled: false }).expect(201);
    expect((await claim().expect(201)).body.job).toBeNull();
    await admin.post('/api/kitchen-print/settings').send({ enabled: true, physicalTestConfirmed: true }).expect(201);
    mkdirSync('uploads/settings', { recursive: true });
    const logoUrl = '/uploads/settings/Cafe Logo.png';
    await sharp({ create: { width: 64, height: 32, channels: 3, background: 'black' } }).png().toFile('.' + logoUrl);
    await prisma.settings.create({ data: { logoUrl, orderApprovalMode: 'REQUIRES_APPROVAL' } });
    const reception = '?destination=RECEPTION';
    const receptionSetup = await admin.post('/api/kitchen-print/settings/provision' + reception).expect(201);
    const auth = 'Bearer ' + receptionSetup.body.credential;
    const receive = () => agent.post('/api/kitchen-print/agent/claim').set('Authorization', auth).send({});
    await admin.post('/api/kitchen-print/settings/test' + reception).expect(201);
    expect((await claim().expect(201)).body.job).toBeNull();
    const testReceipt = (await receive().expect(201)).body.job;
    await agent.post('/api/kitchen-print/agent/finish/' + testReceipt.id).set('Authorization', auth)
      .send({ claimToken: testReceipt.claimToken, result: 'PRINTED' }).expect(201);
    await admin.post('/api/kitchen-print/settings' + reception).send({ enabled: true, physicalTestConfirmed: true }).expect(201);
    const awaitingApproval = await admin.post('/api/orders/pos/walk-in').send(payload).expect(201);
    expect(await prisma.kitchenPrintJob.count({ where: { orderId: awaitingApproval.body.id } })).toBe(0);
    const paid = await admin.patch(`/api/orders/${awaitingApproval.body.id}/mark-paid`).send({ paymentMethod: 'CASH' }).expect(200);
    expect(paid.body.status).toBe('PENDING_APPROVAL');
    expect((await claim().expect(201)).body.job).toBeNull();
    const receipt = (await receive().expect(201)).body.job;
    expect(receipt).toMatchObject({ destination: 'RECEPTION', ticketType: 'RECEIPT', ticket: expect.stringContaining('PAID') });
    expect(Buffer.from(receipt.logo, 'base64')).toEqual(Buffer.alloc(4096, 255));
    await finish(receipt).expect(404);
    await admin.patch(`/api/orders/${awaitingApproval.body.id}/approve`).expect(200);
    expect(await prisma.kitchenPrintJob.count({ where: { orderId: awaitingApproval.body.id, destination: 'KITCHEN' } })).toBe(1);
    expect((await receive().expect(201)).body.job).toBeNull();
    expect((await claim().expect(201)).body.job).toMatchObject({ ticketType: 'PREPARATION', destination: 'KITCHEN', logo: receipt.logo });
    expect(await prisma.kitchenPrintJob.count({ where: { orderId: off.body.id } })).toBe(0);
    await admin.post('/api/kitchen-print/settings').send({ enabled: false }).expect(201);
    await admin.patch(`/api/orders/${off.body.id}/mark-paid`).send({ paymentMethod: 'CASH' }).expect(200);
    await admin.post(`/api/kitchen-stations/admin/${station.body.id}/revoke`).expect(201);
    await kiosk.get('/api/kitchen-stations/queue').expect(401);
  });

  it('checks bot tokens, applies shared limits, and sends queued requests to support', async () => {
    const tokens = new Set<string>();
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('siteverify')) {
        const token = (init?.body as URLSearchParams).get('response') ?? '';
        const reused = tokens.has(token);
        tokens.add(token);
        return new Response(JSON.stringify({ success: !reused, action: 'contact_request', hostname: 'cms.edgepoint.co.nz' }));
      }
      return new Response('{}');
    });
    try {
      const submit = (token: string, email: string, ip = '192.0.2.50') => request(app.getHttpServer())
        .post('/api/contact/requests').set('X-Forwarded-For', ip)
        .send({ name: 'Fixture prospect', message: 'I would like a demo.', kind: 'demo', email, token });
      await submit('first', 'demo.fixture@example.invalid').expect(201);
      await submit('first', 'demo.fixture@example.invalid').expect(400);
      await submit('second', 'DEMO.FIXTURE@example.invalid').expect(201);
      await submit('third', 'demo.fixture@example.invalid').expect(201);
      await submit('fourth', 'demo.fixture@example.invalid').expect('Retry-After', /\d+/).expect(429);
      await request(app.getHttpServer()).post('/api/contact/requests')
        .set('X-Forwarded-For', '192.0.2.50').send({}).expect(400);
      for (let i = 0; i < 4; i++) {
        await submit(`extra-${i}`, `extra-${i}@example.invalid`).expect(201);
      }
      await submit('ip-exceeded', 'unique@example.invalid').expect('Retry-After', /\d+/).expect(429);
      await app.get(ContactController).sendPending();
      const delivery = fetchMock.mock.calls.find(([url]) => String(url).includes('resend'));
      expect(JSON.parse(delivery?.[1]?.body as string).to).toEqual(['support@edgepoint.co.nz']);
      expect(await prisma.contactRequest.count({ where: { email: 'demo.fixture@example.invalid', sentAt: { not: null } } })).toBe(3);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
