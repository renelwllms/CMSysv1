import { createHmac } from 'node:crypto';
import { validWhatsAppSignature } from './whatsapp-webhook-signature';

describe('WhatsApp webhook signature', () => {
  const secret = 'fixture-secret';
  const body = Buffer.from('{ "object": "whatsapp_business_account" }');
  const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

  it('accepts a signature computed over the exact request bytes', () => {
    expect(validWhatsAppSignature(secret, body, signature)).toBe(true);
    expect(validWhatsAppSignature(secret, Buffer.from(JSON.stringify(JSON.parse(body.toString()))), signature)).toBe(false);
  });

  it('rejects missing signatures, altered signatures and an unrelated app secret', () => {
    expect(validWhatsAppSignature(secret, body, undefined)).toBe(false);
    expect(validWhatsAppSignature(secret, body, 'sha256=' + 'a'.repeat(64))).toBe(false);
    expect(validWhatsAppSignature('other', body, signature)).toBe(false);
  });
});
