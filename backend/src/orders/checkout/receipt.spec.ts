import sharp from 'sharp';
import { renderReceipt, type ReceiptData } from './receipt';
import { phoneNumber, validateProof } from './checkout-policy';

describe('Checkout receipt and payment files', () => {
  const receipt: ReceiptData = {
    businessName: 'Octopus Cafe', language: 'INDONESIAN', accent: '#492477',
    receiptNumber: 'RCT-SAMPLE-001', orderNumber: 'ORD-SAMPLE-001', table: '06',
    customerName: 'Rani', cashier: 'Kasir Demo', date: new Date('2026-12-12T05:32:00Z'), method: 'CASH',
    items: [{ name: 'Es Kopi Susu Octopus', options: ['Large', 'Susu oat'], quantity: 1, unitPrice: 35000, subtotal: 35000 }],
    subtotal: 35000, discount: 0, tax: 5250, service: 1750, total: 42000, paid: 42000, change: 8000,
  };

  it('renders PNG receipts with room for long orders in both languages', async () => {
    const normal = await renderReceipt(receipt);
    const long = await renderReceipt({ ...receipt, language: 'ENGLISH',
      items: Array.from({ length: 60 }, () => ({ ...receipt.items[0],
        name: 'Long menu product name with multiple words for readability and wrapping',
        options: Array.from({ length: 12 }, () => 'The extra options are displayed in their own lines'),
      })) });
    const normalMeta = await sharp(normal).metadata();
    const longMeta = await sharp(long).metadata();
    expect(normalMeta).toMatchObject({ format: 'png', width: 980 });
    expect(longMeta.height).toBeGreaterThan(10000);
    expect(long.length).toBeLessThan(5 * 1024 * 1024);
  }, 20000);

  it('normalizes Indonesian and international numbers and rejects spoofed files', async () => {
    expect(phoneNumber('0812 1234 5678')).toBe('+6281212345678');
    expect(phoneNumber('+64 21 234 5678')).toBe('+64212345678');
    expect(phoneNumber('  ')).toBeNull();
    expect(() => phoneNumber('hello')).toThrow();
    await expect(validateProof(Buffer.from('fake'), 'image/jpeg')).rejects.toThrow();
    await expect(validateProof(Buffer.from('fake'), 'application/pdf')).rejects.toThrow();
  });
});
