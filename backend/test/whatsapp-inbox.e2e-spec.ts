import { createHmac, randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserRole } from '@prisma/client';
import axios from 'axios';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const database = process.env.WHATSAPP_INBOX_TEST_DATABASE_URL;
const webhookSecret = 'fixture-whatsapp-secret';
const jwtSecret = 'fixture-inbox-jwt-service';
const account = '10000000001';
const phone = '10000000002';
const api = '/api/whatsapp/inbox';

(database ? describe : describe.skip)('WhatsApp inbox in an isolated database', () => {
  let app: INestApplication;
  let db: PrismaClient;

  async function staff(role: UserRole) {
    const user = await db.user.create({
      data: { email: `${randomUUID()}@example.invalid`, fullName: 'Inbox fixture', password: 'unused', role },
    });
    const sid = randomUUID();
    await db.authGrant.create({ data: { id: sid, userId: user.id, kind: 'session', expiresAt: new Date(Date.now() + 60_000) } });
    return 'Bearer ' + new JwtService({ secret: jwtSecret }).sign({ sub: user.id, sid, kind: 'staff' }, { expiresIn: 60 });
  }

  function incoming(customer: string, messageId: string, text: string, when = Date.now(), senderPhone = phone) {
    return {
      object: 'whatsapp_business_account',
      entry: [{ id: account, changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: senderPhone },
        contacts: [{ wa_id: customer, profile: { name: 'Fixture customer' } }],
        messages: [{ from: customer, id: messageId, timestamp: String(Math.floor(when / 1000)), type: 'text', text: { body: text } }],
      } }] }],
    };
  }

  function webhook(payload: unknown, valid = true) {
    const body = JSON.stringify(payload);
    const signature = createHmac('sha256', valid ? webhookSecret : 'wrong key').update(body).digest('hex');
    return request(app.getHttpServer()).post('/api/webhooks/whatsapp').type('application/json')
      .set('X-Hub-Signature-256', 'sha256=' + signature).send(body);
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = jwtSecret;
    process.env.WHATSAPP_APP_SECRET = webhookSecret;
    db = new PrismaClient({ datasourceUrl: database });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db).compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    app.setGlobalPrefix('api');
    await app.init();
    await db.whatsAppSettings.create({ data: {
      enabled: true, phoneNumberId: phone, businessAccountId: account, accessToken: 'fixture-token',
    } });
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('stores signed messages once and keeps message contents outside the webhook logs', async () => {
    const payload = incoming('64215550111', 'wamid.inbox.fixture.1', 'Can I collect it at three?');
    await webhook(payload, false).expect(403);
    await webhook(incoming('64215550111', 'wamid.foreign.sender', 'Other number', Date.now(), '99999')).expect(200);
    await webhook(payload).expect(200);
    await webhook(payload).expect(200);
    const messages = await db.whatsAppInboxMessage.findMany({ where: { direction: 'INBOUND' } });
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toBe('Can I collect it at three?');
    const logs = await db.whatsAppLog.findMany({ where: { direction: 'INBOUND' }, select: { payload: true } });
    expect(JSON.stringify(logs)).not.toContain('Can I collect it at three?');
  });

  it('enforces staff access and the reply window, and only sends once for a repeated request', async () => {
    const manager = await staff(UserRole.MANAGER);
    const kitchen = await staff(UserRole.KITCHEN);
    await request(app.getHttpServer()).get(api).expect(401);
    await request(app.getHttpServer()).get(api).set('Authorization', kitchen).expect(403);

    await webhook(incoming('64215550112', 'wamid.inbox.fixture.2', 'Hi')).expect(200);
    await webhook(incoming('64215550113', 'wamid.inbox.fixture.3', 'Earlier message', Date.now() - 25 * 3600_000)).expect(200);
    const list = await request(app.getHttpServer()).get(api).set('Authorization', manager).expect(200);
    const open = list.body.conversations.find((row: { customerWaId: string }) => row.customerWaId === '64215550112');
    const expired = list.body.conversations.find((row: { customerWaId: string }) => row.customerWaId === '64215550113');
    const meta = jest.spyOn(axios, 'post').mockResolvedValue({ status: 200, data: { messages: [{ id: 'wamid.mock.reply' }] } });
    try {
      const reply = { text: 'Yes, see you then.', clientId: randomUUID() };
      await request(app.getHttpServer()).post(`${api}/${expired.id}/replies`).set('Authorization', manager).send(reply).expect(409);
      expect(meta).not.toHaveBeenCalled();
      const first = await request(app.getHttpServer()).post(`${api}/${open.id}/replies`).set('Authorization', manager).send(reply).expect(201);
      const repeated = await request(app.getHttpServer()).post(`${api}/${open.id}/replies`).set('Authorization', manager).send(reply).expect(201);
      expect(first.body.state).toBe('ACCEPTED');
      expect(repeated.body.id).toBe(first.body.id);
      expect(meta).toHaveBeenCalledTimes(1);
      const thread = await request(app.getHttpServer()).get(`${api}/${open.id}`).set('Authorization', manager).expect(200);
      expect(thread.body.messages.map((message: { body: string }) => message.body)).toEqual(['Hi', reply.text]);
    } finally { meta.mockRestore(); }
  });
});
