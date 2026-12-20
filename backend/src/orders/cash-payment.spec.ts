import { Prisma } from '@prisma/client';
import { validate } from 'class-validator';
import { MarkOrderPaidDto, OrderPaymentMethod } from './dto/mark-order-paid.dto';
import { OrdersService } from './orders.service';

describe('Cash payment', () => {
  const update = jest.fn();
  const tx = {
    user: { findUnique: async () => null },
    checkoutSettings: { findUnique: async () => null },
    kitchenPrinter: { findUnique: async () => null },
    order: {
      findUnique: async () => ({
        orderNumber: 'ORD-1', status: 'WAITING',
        paymentStatus: 'PARTIAL',
        totalAmount: new Prisma.Decimal('15.30'),
        payments: [{ status: 'PARTIAL', amount: new Prisma.Decimal('5.10') }],
      }),
      update,
    },
  };
  const orders = new OrdersService(
    { $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never,
    { emitOrderPaymentUpdated: jest.fn() } as never,
  );
  beforeEach(() => { update.mockClear(); });

  it.each([[10.20, '0'], [20, '9.8']])('records the balance and change for %s tendered', async (cash, change) => {
    await orders.markAsPaid('order', 'staff', OrderPaymentMethod.CASH, cash);
    const payment = update.mock.calls[0][0].data.payments.create;
    expect(payment.amount.toString()).toBe('10.2');
    expect(payment.cashTendered).toBe(cash);
    expect(payment.changeDue.toString()).toBe(change);
  });

  it('rejects insufficient cash and cash on non-cash payments before writing', async () => {
    await expect(orders.markAsPaid('order', 'staff', OrderPaymentMethod.CASH, 10.19)).rejects.toThrow('less than');
    await expect(orders.markAsPaid('order', 'staff', OrderPaymentMethod.QRIS, 20)).rejects.toThrow('only valid');
    expect(update).not.toHaveBeenCalled();
  });

  it.each([-1, 1.234, 100_000_000, null, '20'])('rejects invalid tender %p', async cashTendered => {
    const dto = Object.assign(new MarkOrderPaidDto(), { paymentMethod: 'CASH', cashTendered });
    expect(await validate(dto)).toEqual([expect.objectContaining({ property: 'cashTendered' })]);
  });
});
