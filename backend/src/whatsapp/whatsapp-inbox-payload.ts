const day = 24 * 60 * 60_000;

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown, maximum: number) =>
  typeof value === 'string' ? value.trim().slice(0, maximum) || null : null;
const senderId = (value: unknown) => typeof value === 'string' && /^[1-9]\d{6,15}$/.test(value) ? value : null;
const messageId = (value: unknown) => typeof value === 'string' && /^[\w.+=/-]{1,256}$/.test(value) ? value : null;

const knownKinds = new Set(['text', 'button', 'interactive', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts', 'reaction']);

export type IncomingWhatsAppMessage = {
  providerId: string;
  customerWaId: string;
  customerName: string | null;
  kind: string;
  body: string | null;
  occurredAt: Date;
};

export function parseWhatsAppWebhook(payload: unknown, account: string, phone: string, now = Date.now()) {
  const root = asObject(payload);
  const messages: IncomingWhatsAppMessage[] = [];
  if (root.object !== 'whatsapp_business_account') return messages;
  for (const item of items(root.entry)) {
    const entry = asObject(item);
    if (entry.id !== account) continue;
    for (const item of items(entry.changes)) {
      const change = asObject(item);
      const value = asObject(change.value);
      if (change.field !== 'messages' || asObject(value.metadata).phone_number_id !== phone) continue;
      const contacts = new Map(items(value.contacts).map(item => {
        const contact = asObject(item);
        return [senderId(contact.wa_id), text(asObject(contact.profile).name, 120)];
      }));
      for (const item of items(value.messages)) {
        const message = asObject(item);
        const customerWaId = senderId(message.from);
        const providerId = messageId(message.id);
        const timestamp = typeof message.timestamp === 'string' && /^\d{9,12}$/.test(message.timestamp)
          ? Number(message.timestamp) * 1000 : NaN;
        if (!customerWaId || !providerId || !Number.isFinite(timestamp) || timestamp > now + day) continue;
        const kind = typeof message.type === 'string' && knownKinds.has(message.type) ? message.type : 'unknown';
        const content = asObject(message[kind]);
        const button = asObject(content.button_reply);
        const list = asObject(content.list_reply);
        const body = kind === 'text' ? text(content.body, 4096)
          : kind === 'button' ? text(content.text, 4096)
          : kind === 'interactive' ? text(button.title ?? list.title, 4096)
          : ['image', 'video', 'document'].includes(kind) ? text(content.caption, 4096) : null;
        messages.push({
          providerId, customerWaId, customerName: contacts.get(customerWaId) ?? null,
          kind, body, occurredAt: new Date(Math.min(timestamp, now)),
        });
      }
    }
  }
  return messages;
}

export function replyExpiresAt(lastInboundAt: Date) {
  return new Date(lastInboundAt.getTime() + day);
}
