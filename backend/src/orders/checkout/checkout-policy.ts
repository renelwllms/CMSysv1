import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CheckoutSettings, Language, Prisma, Settings } from '@prisma/client';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { OrderPaymentMethod } from '../dto/mark-order-paid.dto';

export const consentVersion = 'octopus-transactional-v2';
export const maxProofBytes = 5 * 1024 * 1024;
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export const checkoutDetails = (config: CheckoutSettings, business: Settings | null) => ({
  methods: [
    ...(config.counterEnabled ? [OrderPaymentMethod.CASH] : []),
    ...(config.qrisEnabled && config.qrisAssetId ? [OrderPaymentMethod.QRIS] : []),
    ...(config.transferEnabled && business?.bankName && business.bankAccountNumber && business.bankAccountHolder
      ? [OrderPaymentMethod.BANK_TRANSFER] : []),
  ],
  qrisAssetId: config.qrisAssetId,
  bankName: business?.bankName ?? null,
  bankNumber: business?.bankAccountNumber ?? null,
  bankHolder: business?.bankAccountHolder ?? null,
  instructions: {
    CASH: {
      id: config.counterId || 'Tunjukkan nomor pesanan ini dan bayar di kasir.',
      en: config.counterEn || 'Show this order number and pay at the counter.',
    },
    QRIS: {
      id: config.qrisId || 'Pindai QRIS resmi, bayar sesuai nominal, lalu unggah bukti pembayaran.',
      en: config.qrisEn || 'Scan the official merchant QRIS, pay the exact amount, then upload your proof.',
    },
    BANK_TRANSFER: {
      id: config.transferId || business?.bankPaymentInstructions || 'Transfer sesuai nominal dengan nomor pesanan sebagai referensi.',
      en: config.transferEn || 'Transfer the exact amount using your order number as the reference.',
    },
  },
});

export function phoneNumber(value?: string) {
  if (!value?.trim()) return null;
  if (!/^\+?[0-9 ().-]+$/.test(value.trim())) throw new BadRequestException('INVALID_WHATSAPP');
  const digits = value.replace(/[^0-9]/g, '');
  const country = '62';
  const number = value.trim().startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2)
    : digits.startsWith(country) ? digits : country + digits.replace(/^0/, '');
  if (!/^[1-9]\d{7,14}$/.test(number) || (number.startsWith('62') && !/^62[1-9]\d{7,11}$/.test(number))) {
    throw new BadRequestException('INVALID_WHATSAPP');
  }
  return '+' + number;
}

export function trackingToken(id: string) {
  const secret = process.env.QR_TRACKING_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('QR tracking secret is missing');
  return createHmac('sha256', secret).update('brewpoint:qr-order:' + id).digest('base64url');
}

export function assertTracking(id: string, authorization?: string) {
  const expected = Buffer.from('Bearer ' + trackingToken(id));
  const received = Buffer.from(authorization ?? '');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new NotFoundException('Order not found');
  }
}

export type Modifier = { label: string; price: number };
export type ProductSnapshot = { name: string; nameId: string | null; category: string; modifiers: Modifier[] };

export function productModifiers(value: Prisma.JsonValue | undefined): Modifier[] {
  return Array.isArray(value) ? value as Modifier[] : [];
}

export function charge(subtotal: Prisma.Decimal, rate?: Prisma.Decimal | null) {
  return subtotal.mul(rate ?? 0).div(100).toDecimalPlaces(2);
}

export const localeCode = (language: Language) => language === 'ENGLISH' ? 'en' : 'id';
export const rupiah = (value: number | Prisma.Decimal | string) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR',
    minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value));

export async function validateProof(content: Buffer, mime: string) {
  if (!content?.length || content.length > maxProofBytes) throw new BadRequestException('INVALID_PROOF_SIZE');
  if (mime === 'application/pdf') {
    if (!/^%PDF-1\.[0-7]|^%PDF-2\.0/.test(content.subarray(0, 8).toString()) ||
      !/%%EOF\s*$/.test(content.subarray(-1024).toString())) throw new BadRequestException('INVALID_PROOF_FILE');
  } else {
    const format = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' }[mime];
    if (!format) throw new BadRequestException('INVALID_PROOF_FILE');
    try {
      const decoder = sharp(content, { limitInputPixels: 16_000_000, failOn: 'error' });
      const meta = await decoder.metadata();
      if (meta.format !== format || (meta.pages ?? 1) > 1) throw new Error('Unexpected image format');
      await decoder.stats();
    } catch {
      throw new BadRequestException('INVALID_PROOF_FILE');
    }
  }
  return { content, mime, fingerprint: digest(content) };
}
