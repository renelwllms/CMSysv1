import { OrderStatus, PaymentStatus, PrismaClient } from '@prisma/client';
import { OrderPaymentMethod } from '../src/orders/dto/mark-order-paid.dto';
import { OrdersGateway } from '../src/orders/orders.gateway';
import { OrdersService } from '../src/orders/orders.service';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.POS_INTEGRATION_DATABASE_URL;

(databaseUrl ? describe : describe.skip)('POS orders with an isolated database', () => {
  let prisma: PrismaClient;
  let orders: OrdersService;

  beforeAll(() => {
    prisma = new PrismaClient({ datasourceUrl: databaseUrl });
    orders = new OrdersService(prisma as PrismaService, {
      emitOrderCreated: jest.fn(),
      emitOrderStatusChanged: jest.fn(),
      emitOrderPaymentUpdated: jest.fn(),
    } as unknown as OrdersGateway);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const payload = (menuItemId: string, ...quantities: number[]) => ({
    customerName: 'POS integration fixture',
    customerPhone: '12345',
    language: 'ENGLISH' as const,
    items: quantities.map(quantity => ({ menuItemId, quantity })),
  });

  it('reserves cabinet stock once, rolls back failed edits, and returns unused stock on closure', async () => {
    const item = await prisma.menuItem.create({
      data: { name: 'Pastry', price: 12000, category: 'CABINET_FOOD', stockQty: 3 },
    });
    const getStock = async () => (await prisma.menuItem.findUniqueOrThrow({ where: { id: item.id } })).stockQty;

    await expect(orders.create(payload(item.id, 2, 2))).rejects.toThrow('Insufficient stock');
    expect(await getStock()).toBe(3);

    const contenders = await Promise.allSettled([
      orders.create(payload(item.id, 2)),
      orders.create(payload(item.id, 2)),
    ]);
    const successes = contenders.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    expect(successes).toHaveLength(1);
    expect(await getStock()).toBe(1);

    const order = successes[0];
    await orders.update(order.id, { items: payload(item.id, 1).items });
    expect(await getStock()).toBe(2);
    await expect(orders.update(order.id, { items: payload(item.id, 4).items })).rejects.toThrow('Insufficient stock');
    expect((await orders.findOne(order.id)).orderItems[0].quantity).toBe(1);
    await Promise.all([orders.cancelOrder(order.id), orders.cancelOrder(order.id)]);
    expect(await getStock()).toBe(3);

    const expiring = await orders.create(payload(item.id, 1));
    await prisma.order.update({
      where: { id: expiring.id },
      data: { createdAt: new Date(Date.now() - 7_200_000) },
    });
    await orders.clearUnpaidOrders();
    expect((await orders.findOne(expiring.id)).status).toBe(OrderStatus.CANCELLED);
    expect(await getStock()).toBe(3);
  });

  it('assigns distinct order numbers, records payment once, and reports the payment day', async () => {
    const staff = await prisma.user.create({
      data: { fullName: 'Test cashier', email: 'cashier@example.invalid', password: 'fixture', role: 'STAFF' },
    });
    const item = await prisma.menuItem.create({
      data: { name: 'Coffee', price: 18000, category: 'DRINKS' },
    });
    const created = await Promise.all(Array.from({ length: 5 }, () => orders.create(payload(item.id, 1))));
    expect(new Set(created.map(order => order.orderNumber)).size).toBe(5);

    const [order] = created;
    await prisma.order.update({
      where: { id: order.id },
      data: { createdAt: new Date(Date.now() - 172_800_000) },
    });
    await Promise.all([
      orders.markAsPaid(order.id, staff.id, OrderPaymentMethod.QRIS),
      orders.markAsPaid(order.id, staff.id, OrderPaymentMethod.QRIS),
    ]);
    const payments = await prisma.payment.findMany({ where: { orderId: order.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0].paymentMethod).toBe(OrderPaymentMethod.QRIS);
    expect(Number(payments[0].amount)).toBe(18000);
    await expect(orders.update(order.id, { items: payload(item.id, 2).items })).rejects.toThrow('after payment');
    expect(Number((await orders.getOrderStats()).todayRevenue)).toBe(18000);
    expect((await orders.getAnalytics()).todayRevenue).toBe(18000);
  });

  it('ranks available items by recently paid quantities and excludes closed orders', async () => {
    const [popular, regular, unavailable, excluded] = await Promise.all(
      ['Espresso', 'Tea', 'Unavailable drink', 'Excluded drink'].map(name =>
        prisma.menuItem.create({ data: { name, price: 5, category: 'DRINKS' } }),
      ),
    );
    const now = new Date();
    const recent = new Date(now.getTime() - 60_000);
    const old = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000);

    const [winner, paid, hidden, closed, older] = await Promise.all([
      orders.create(payload(popular.id, 2, 3)),
      orders.create(payload(regular.id, 2)),
      orders.create(payload(unavailable.id, 30)),
      orders.create(payload(excluded.id, 20)),
      orders.create(payload(excluded.id, 20)),
    ]);
    await orders.create(payload(regular.id, 50));
    await prisma.order.updateMany({
      where: { id: { in: [winner.id, paid.id, hidden.id, closed.id, older.id] } },
      data: { paymentStatus: PaymentStatus.PAID, paidAt: recent },
    });
    await prisma.order.update({ where: { id: closed.id }, data: { status: OrderStatus.CANCELLED } });
    await prisma.order.update({ where: { id: older.id }, data: { paidAt: old } });
    await prisma.menuItem.update({ where: { id: unavailable.id }, data: { isAvailable: false } });

    const fixtures = new Set([popular.id, regular.id, unavailable.id, excluded.id]);
    const ranking = await orders.getPosPopularItems();
    expect(ranking.filter(id => fixtures.has(id))).toEqual([popular.id, regular.id]);
  });
});
