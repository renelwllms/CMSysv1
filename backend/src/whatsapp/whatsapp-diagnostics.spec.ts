import { WhatsAppMessageDirection } from '@prisma/client';
import { whatsappDiagnostic } from './whatsapp-diagnostics';

describe('WhatsApp diagnostics', () => {
  const entry = {
    id: 'log-1',
    direction: WhatsAppMessageDirection.OUTBOUND,
    createdAt: new Date('2026-12-12T04:21:04.000Z'),
    statusCode: 400,
    errorMessage: null,
  };

  it('returns structured Meta error codes without returning the provider message or contents', () => {
    const event = whatsappDiagnostic({
      ...entry,
      errorMessage: JSON.stringify({
        error: { code: 10, error_subcode: 123, type: 'OAuthException', message: 'Private token and phone number' },
        secret: 'Private access token',
      }),
    });
    expect(event).toMatchObject({ outcome: 'FAILED', statusCode: 400, metaCode: 10, metaSubcode: 123, metaType: 'OAuthException' });
    expect(JSON.stringify(event)).not.toContain('Private');
  });

  it('shows blocked, accepted and webhook events with distinct outcomes', () => {
    expect(whatsappDiagnostic({ ...entry, statusCode: null, errorMessage: '{"localCode":"DISABLED"}' }).outcome).toBe('BLOCKED');
    expect(whatsappDiagnostic({ ...entry, statusCode: 200 }).outcome).toBe('ACCEPTED');
    expect(whatsappDiagnostic({ ...entry, direction: WhatsAppMessageDirection.INBOUND, statusCode: null }).outcome).toBe('WEBHOOK');
  });

  it('handles old transport logs and filters unrecognized strings', () => {
    expect(whatsappDiagnostic({ ...entry, statusCode: null, errorMessage: 'Old private transport error' }).transportCode).toBeNull();
    expect(whatsappDiagnostic({ ...entry, statusCode: null, errorMessage: '{"transportCode":"ETIMEDOUT"}' }).transportCode).toBe('ETIMEDOUT');
    expect(whatsappDiagnostic({ ...entry, errorMessage: '{"error":{"type":"private value"}}' }).metaType).toBeNull();
  });
});
