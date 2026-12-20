export type Method = 'CASH' | 'QRIS' | 'BANK_TRANSFER';
export const methods: Record<Method, { id: string; en: string }> = {
  CASH: { id: 'Bayar di Kasir', en: 'Pay at Counter' },
  QRIS: { id: 'QRIS', en: 'QRIS' },
  BANK_TRANSFER: { id: 'Transfer Bank', en: 'Bank Transfer' },
};
export type CheckoutConfig = {
  enabled: boolean; messagingEnabled?: boolean; tableNumber: string | null; methods: Method[]; businessName?: string; logoUrl?: string; businessAddress?: string; businessWhatsApp?: string;
  taxRate: number; serviceChargeRate: number; cashierSound: boolean; kitchenSound: boolean;
};

export const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';

export function brandAsset(path: string) {
  return new URL(path, apiBase).toString();
}

export function countdown(seconds: number) {
  const remaining = Math.max(0, seconds);
  const color = remaining < 300 ? 'text-[#9d252d]' : remaining < 900 ? 'text-[#85500c]' : 'text-[#17603b]';
  return { text: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`, color };
}

export function paymentError(error: unknown, fallback: string) {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof message === 'string' ? message : fallback;
}

export function paymentChat(phone: string | undefined, orderNumber: string, language: 'id' | 'en') {
  const digits = phone?.replace(/[^0-9]/g, '').replace(/^0/, '62');
  if (!digits || !/^[1-9]\d{7,14}$/.test(digits)) return;
  const message = language === 'id'
    ? `Mohon bantuan untuk pembayaran pesanan ${orderNumber}.`
    : `Please help me with payment for order ${orderNumber}.`;
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
}
