import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';

describe('WhatsApp webhook', () => {
  const previous = process.env.WHATSAPP_APP_SECRET;
  const logInboundWebhook = jest.fn();
  const path = '/webhooks/whatsapp';
  const body = '{ "entry": [] }';
  const signature = 'sha256=' + createHmac('sha256', 'test-secret').update(body).digest('hex');
  let app: INestApplication;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [WhatsappController],
      providers: [{ provide: WhatsappService, useValue: { logInboundWebhook,
        getSettings: async () => ({ webhookVerifyToken: 'verify' }) } }],
    }).compile();
    app = mod.createNestApplication({ rawBody: true });
    await app.init();
  });
  beforeEach(() => {
    process.env.WHATSAPP_APP_SECRET = 'test-secret';
    logInboundWebhook.mockClear();
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = previous;
    await app.close();
  });
  const post = () => request(app.getHttpServer()).post(path).type('json');
  it('accepts a signature over the original bytes', async () => {
    await post().set('X-Hub-Signature-256', signature).send(body).expect(200);
    expect(logInboundWebhook).toHaveBeenCalledWith({ entry: [] });
  });
  it('rejects changed whitespace, missing and malformed signatures', async () => {
    await post().set('X-Hub-Signature-256', signature).send('{"entry":[]}').expect(403);
    await post().send(body).expect(403);
    await post().set('X-Hub-Signature-256', 'sha256=bad').send(body).expect(403);
    expect(logInboundWebhook).not.toHaveBeenCalled();
  });
  it('fails closed if the app secret is missing', async () => {
    delete process.env.WHATSAPP_APP_SECRET;
    await post().set('X-Hub-Signature-256', signature).send(body).expect(503);
    expect(logInboundWebhook).not.toHaveBeenCalled();
  });
  it('keeps the GET challenge separate from event authentication', async () => {
    await request(app.getHttpServer()).get(path)
      .query({'hub.mode':'subscribe','hub.verify_token':'verify','hub.challenge':'123'})
      .expect(200, '123');
    await request(app.getHttpServer()).get(path).expect(403);
  });
});
