import type { Order } from '@/types';

export function balanceDue(order: Order) {
  const paid = (order.payments ?? []).reduce((sum, payment) =>
    payment.status === 'PAID' || payment.status === 'PARTIAL'
      ? sum + Math.round(Number(payment.amount) * 100)
      : sum, 0);
  return (Math.round(Number(order.totalAmount) * 100) - paid) / 100;
}

export function calculateCash(input: string, due: number) {
  const tender = Number(input.replace(',', '.'));
  const valid = /^\d+(?:[.,]\d{1,2})?$/.test(input) && tender <= 99_999_999.99;
  const difference = valid ? (Math.round(tender * 100) - Math.round(due * 100)) / 100 : null;
  return {
    tender: difference !== null && difference >= 0 ? tender : undefined,
    difference,
  };
}
