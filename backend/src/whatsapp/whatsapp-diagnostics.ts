import { WhatsAppMessageDirection } from '@prisma/client';

export const localFailureMessages = {
  DISABLED: 'Turn on WhatsApp messaging in Settings.',
  MISSING_CONFIGURATION: 'Save the Phone Number ID and access token before sending.',
  INVALID_RECIPIENT: 'Enter a valid international phone number or set a default country code.',
  INVALID_MESSAGE: 'Check the required fields for this message type.',
} as const;

export type WhatsAppLocalFailure = keyof typeof localFailureMessages;

const metaHints: Record<number, string> = {
  10: 'Check that the Meta app and token can send messages for this WhatsApp Business account and phone number.',
  100: 'Check the phone number ID and request parameters in Meta.',
  190: 'Check whether the Meta access token is valid.',
  200: 'Check that the Meta token and system user have permission for this WhatsApp Business account.',
};

const metaTypes = new Set(['OAuthException', 'GraphMethodException', 'WhatsAppApiException', 'APIException']);
const transportCodes = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ERR_NETWORK']);

type LogEntry = {
  id: string;
  direction: WhatsAppMessageDirection;
  createdAt: Date;
  statusCode: number | null;
  errorMessage: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readError(message: string | null) {
  if (message) {
    try {
      return asRecord(JSON.parse(message));
    } catch {
      // Older transport failures may have been stored as unstructured text.
    }
  }
  return {};
}

function safeInteger(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function whatsappDiagnostic(entry: LogEntry) {
  const { id, createdAt, statusCode, direction } = entry;
  const base = { id, createdAt, statusCode, metaCode: null, metaSubcode: null, metaType: null, transportCode: null };

  if (direction === WhatsAppMessageDirection.INBOUND) {
    return { ...base, outcome: 'WEBHOOK' as const, summary: 'Webhook received by BrewPoint' };
  }
  if (statusCode !== null && statusCode >= 200 && statusCode < 300 && entry.errorMessage === null) {
    return { ...base, outcome: 'ACCEPTED' as const, summary: 'Accepted by Meta' };
  }

  const error = readError(entry.errorMessage);
  if (typeof error.localCode === 'string' && Object.hasOwn(localFailureMessages, error.localCode)) {
    return { ...base, outcome: 'BLOCKED' as const, summary: localFailureMessages[error.localCode as WhatsAppLocalFailure] };
  }
  const meta = asRecord(error.error);
  const metaCode = safeInteger(meta.code);
  const metaSubcode = safeInteger(meta.error_subcode);
  const metaType = typeof meta.type === 'string' && metaTypes.has(meta.type) ? meta.type : null;
  const transportCode = typeof error.transportCode === 'string' && transportCodes.has(error.transportCode)
    ? error.transportCode : null;
  return {
    ...base, metaCode, metaSubcode, metaType, transportCode, outcome: 'FAILED' as const,
    summary: metaCode !== null && metaHints[metaCode] ? metaHints[metaCode]
      : statusCode !== null ? 'Meta rejected the messaging request.'
      : 'BrewPoint did not receive a success response from Meta.',
  };
}
