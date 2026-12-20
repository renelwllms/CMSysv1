import { Prisma } from '@prisma/client';

export const ticketDetails = {
  table: { select: { tableNumber: true } },
  orderItems: { include: { menuItem: { select: { name: true } } } },
} as const;

export function renderKitchenTicket(order: Prisma.OrderGetPayload<{ include: typeof ticketDetails }>, reprint = false) {
  const when = new Intl.DateTimeFormat('en-NZ', {
    dateStyle: 'short', timeStyle: 'short',
    timeZone: process.env.BUSINESS_TIME_ZONE || 'Pacific/Auckland',
  }).format(order.createdAt);
  return [
    reprint ? 'KITCHEN REPRINT' : 'KITCHEN ORDER',
    order.source + ' ' + order.orderNumber,
    when,
    order.notes?.startsWith('[TAKEAWAY]') || !order.table ? 'Takeaway' : `Table ${order.table.tableNumber}`,
    '',
    ...order.orderItems.flatMap(item => {
      const snapshot = item.productSnapshot as { name?: string; modifiers?: { label: string }[] } | null;
      return [
        `${item.quantity} x ${snapshot?.name ?? item.menuItem.name}${item.sizeLabel ? ` (${item.sizeLabel})` : ''}`,
        ...(snapshot?.modifiers?.map(option => `  + ${option.label}`) ?? []),
        ...(item.notes ? [`  ${item.notes}`] : []),
      ];
    }),
    ...(order.notes ? ['', `Order note: ${order.notes}`] : []),
    ...(order.cakeNotes ? [`Cake note: ${order.cakeNotes}`] : []),
  ].join('\n');
}

export async function queueKitchenTicket(tx: Prisma.TransactionClient, order: Prisma.OrderGetPayload<{ include: typeof ticketDetails }>) {
  const touched = await tx.order.updateMany({
    where: { id: order.id, kitchenEnteredAt: null },
    data: { kitchenEnteredAt: new Date() },
  });
  if (!touched.count) return;
  const [printer] = await tx.$queryRaw<{ enabled: boolean }[]>`
    SELECT enabled FROM "KitchenPrinter" WHERE destination = 'KITCHEN' FOR SHARE
  `;
  if (!printer?.enabled) return;
  await tx.kitchenPrintJob.create({
    data: { destination: 'KITCHEN', ticketType: 'PREPARATION', orderId: order.id, originalKey: order.id, kind: 'ORIGINAL', ticket: renderKitchenTicket(order) },
  });
}

export type Destination = 'KITCHEN' | 'RECEPTION';
type TicketOrder = Prisma.OrderGetPayload<{ include: typeof ticketDetails }>;

export async function renderReceiptTicket(tx: Prisma.TransactionClient, order: TicketOrder, method: string, reprint = false) {
  const business = await tx.settings.findFirst();
  return [
    business?.businessName, business?.businessAddress,
    reprint ? 'PAID RECEIPT - REPRINT' : 'PAID RECEIPT',
    order.receiptNumber, order.orderNumber, order.paidAt?.toISOString(),
    ...order.orderItems.map(item => {
      const snapshot = item.productSnapshot as { name?: string; modifiers?: { label: string }[] } | null;
      const options = [item.sizeLabel, ...snapshot?.modifiers?.map(option => option.label) ?? []].filter(Boolean);
      return item.quantity + ' x ' + [snapshot?.name ?? item.menuItem.name, ...options].join(' / ') + '  ' + item.subtotal;
    }),
    order.checkoutTax && 'Tax  ' + order.checkoutTax,
    order.checkoutService && 'Service  ' + order.checkoutService,
    'Total  ' + (business?.currency ?? 'IDR') + ' ' + order.totalAmount,
    'PAID  ' + method.replace(/_/g, ' '),
  ].filter(Boolean).join('\n');
}

export async function queueReceipt(tx: Prisma.TransactionClient, order: TicketOrder, method: string) {
  const printer = await tx.kitchenPrinter.findUnique({ where: { destination: 'RECEPTION' } });
  if (!printer?.enabled) return;
  await tx.kitchenPrintJob.create({ data: {
    destination: 'RECEPTION', ticketType: 'RECEIPT', kind: 'ORIGINAL',
    orderId: order.id, originalKey: 'receipt:' + order.id, ticket: await renderReceiptTicket(tx, order, method),
  } });
}
