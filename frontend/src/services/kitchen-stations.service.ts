import api from '@/lib/axios';
import type { Order, OrderItem, OrderStatus } from '@/types';

export type KitchenOrder = Pick<Order, 'source' | 'id' | 'orderNumber' | 'status' | 'createdAt' | 'notes'> & {
  customerName?: string;
  qrOrder?: boolean;
  kitchenEnteredAt?: string | null;
  table?: { tableNumber: string };
  orderItems: (Pick<OrderItem, 'id' | 'quantity' | 'sizeLabel' | 'notes'> & { modifiers?: string[]; menuItem?: { name: string; category?: string } })[];
};

export type KitchenStation = { id: string; name: string; expiresAt: string; pairedAt?: string };

export const kitchenStations = {
  async session() {
    const { data } = await api.get<KitchenStation>('/kitchen-stations/session', { timeout: 4000 });
    return data;
  },
  async pair(code: string) {
    await api.post('/kitchen-stations/pair', { code });
  },
  async queue(signal: AbortSignal) {
    const { data } = await api.get<KitchenOrder[]>('/kitchen-stations/queue', { signal });
    return data;
  },
  async updateStatus(id: string, status: OrderStatus) {
    await api.patch(`/kitchen-stations/orders/${id}`, { status });
  },
};
