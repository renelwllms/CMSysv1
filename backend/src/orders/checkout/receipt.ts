import { Language } from '@prisma/client';
import sharp from 'sharp';
import { rupiah } from './checkout-policy';

type Money = number | string;
export type ReceiptData = {
  businessName: string; address?: string | null; businessWhatsApp?: string | null; logo?: Buffer;
  accent: string; tray?: string | null; language: Language; receiptNumber: string; orderNumber: string;
  table?: string | null; customerName: string; cashier?: string | null; date: Date; method: keyof typeof paymentLabels;
  items: { name: string; options?: string[]; quantity: number; unitPrice: Money; subtotal: Money }[];
  subtotal: Money; discount: Money; tax: Money; service: Money; total: Money;
  paid: Money; change?: Money | null;
};

export const paymentLabels = {
  CASH: { id: 'Bayar di Kasir', en: 'Pay at Counter' },
  QRIS: { id: 'QRIS', en: 'QRIS' },
  BANK_TRANSFER: { id: 'Transfer Bank', en: 'Bank Transfer' },
};

export const trayDefault = {
  id: 'Mohon letakkan piring, gelas, dan peralatan makan di atas nampan, lalu kembalikan nampan ke area pengembalian dekat kasir.',
  en: 'Please place plates, glasses, and cutlery on the tray and return it to the tray station near the counter.',
};

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char] ?? '');

function wrap(text: string, fontSize: number, maxWidth: number) {
  const width = (character: string) => {
    if (/\p{Mark}/u.test(character)) return 0;
    if (character === ' ') return 0.36;
    if (/[^\x00-\x7f]/u.test(character)) return 1.13;
    if (/[MWmw@%&]/.test(character)) return 1;
    return 0.73;
  };
  const limit = (maxWidth - 12) / fontSize;
  const lines: string[] = [];
  let line = '';
  let used = 0;
  const flush = () => {
    if (line) lines.push(line);
    line = '';
    used = 0;
  };
  for (const word of text.trim().split(/\s+/u)) {
    const letters = Array.from(word);
    const wordWidth = letters.reduce((sum, character) => sum + width(character), 0);
    if (line && used + 0.36 + wordWidth > limit) flush();
    if (line) { line += ' '; used += 0.36; }
    for (const character of letters) {
      const size = width(character);
      if (used + size > limit) flush();
      line += character;
      used += size;
    }
  }
  flush();
  return lines;
}

export async function renderReceipt(receipt: ReceiptData) {
  const id = receipt.language === Language.INDONESIAN;
  const label = (indo: string, eng: string) => id ? indo : eng;
  const ink = '#23211e';
  const width = 980;
  const elements: string[] = [];
  let y = 80;
  function line(value: string, x: number, size: number, color = ink, weight = 400, anchor = 'start') {
    elements.push(`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${xml(value)}</text>`);
  }
  function paragraph(value: string, x: number, size: number, available: number, color?: string, weight?: number) {
    for (const valuePart of wrap(value, size, available)) { line(valuePart, x, size, color, weight); y += size + 11; }
  }
  function centered(value: string, size: number, weight = 400) {
    for (const part of wrap(value, size, 820)) {
      line(part, width / 2, size, ink, weight, 'middle');
      y += size + 10;
    }
  }
  function separator() {
    elements.push(`<path d="M58 ${y}H922" stroke="#706c64" stroke-width="2" stroke-dasharray="13 8"/>`);
    y += 50;
  }
  function row(title: string, value: string, bold = false) {
    line(title, 58, bold ? 32 : 26, ink, bold ? 700 : 400);
    const lines = wrap(value, bold ? 32 : 26, 490);
    for (const part of lines) {
      line(part, 922, bold ? 32 : 26, ink, bold ? 700 : 500, 'end');
      y += 42;
    }
    if (lines.length === 0) y += 42;
  }

  if (receipt.logo) {
    const logo = await sharp(receipt.logo).greyscale().resize({ width: 220, height: 128, fit: 'inside' }).png().toBuffer();
    elements.push(`<image x="380" y="${y - 24}" width="220" height="128" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${logo.toString('base64')}"/>`);
    y += 152;
  }
  centered(receipt.businessName.toLocaleUpperCase(), 48, 700);
  if (receipt.address) centered(receipt.address, 25);
  if (receipt.businessWhatsApp) centered('WhatsApp ' + receipt.businessWhatsApp, 25);
  y += 16;
  centered('LUNAS / PAID', 28, 700);
  separator();
  row(label('Nomor Struk', 'Receipt number'), receipt.receiptNumber);
  row(label('Nomor Pesanan', 'Order number'), receipt.orderNumber);
  row(label('Meja', 'Table'), receipt.table ?? '-');
  row(label('Pelanggan', 'Customer'), receipt.customerName);
  row(label('Waktu', 'Date and time'), new Intl.DateTimeFormat(id ? 'id-ID' : 'en-GB', {
    timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short',
  }).format(receipt.date) + ' WIB');
  row(label('Kasir', 'Cashier'), receipt.cashier ?? '-');
  row(label('Pembayaran', 'Payment'), paymentLabels[receipt.method]?.[id ? 'id' : 'en'] ?? receipt.method);
  y -= 12;
  separator();
  for (const item of receipt.items) {
    const start = y;
    paragraph(item.name, 58, 29, 590, ink, 700);
    const end = y;
    y = start;
    for (const part of wrap(rupiah(item.subtotal), 29, 260)) {
      line(part, 922, 29, ink, 400, 'end');
      y += 40;
    }
    y = Math.max(y, end);
    if (item.options?.length) paragraph(item.options.join(' · '), 58, 23, 864);
    paragraph(`${item.quantity} × ${rupiah(item.unitPrice)}`, 58, 24, 864);
    y += 10;
  }
  separator();
  row('Subtotal', rupiah(receipt.subtotal));
  row(label('Diskon', 'Discount'), rupiah(receipt.discount));
  row(label('Pajak', 'Tax'), rupiah(receipt.tax));
  row(label('Layanan', 'Service charge'), rupiah(receipt.service));
  row('Total', rupiah(receipt.total), true);
  row(label('Jumlah dibayar', 'Amount paid'), rupiah(receipt.paid));
  if (receipt.change != null) row(label('Kembalian', 'Change'), rupiah(receipt.change));
  separator();
  paragraph(label('Pengembalian nampan', 'Tray return'), 58, 27, 864, ink, 700);
  paragraph(receipt.tray || trayDefault[id ? 'id' : 'en'], 58, 23, 864, '#423f39');
  y += 14;
  centered(label('Terima kasih. Selamat menikmati!', 'Thank you. Enjoy your meal!'), 26, 700);
  y += 10;
  centered('Powered by BrewPoint', 21);
  const height = y + 58;
  const scale = Math.min(1, 31_500 / height);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.floor(width * scale)}"
    height="${Math.floor(height * scale)}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#e4e1da"/>
    <rect x="16" y="8" width="948" height="${height - 16}" fill="#faf8f2"/>
    <g font-family="DejaVu Sans Mono, monospace">${elements.join('')}</g></svg>`;
  return sharp(Buffer.from(svg), { limitInputPixels: 85_000_000 }).png({ palette: true, colours: 128 }).toBuffer();
}
