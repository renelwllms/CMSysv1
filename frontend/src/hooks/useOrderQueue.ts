import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import type { Order } from '@/types';

const orderEvents = ['order:created', 'order:statusChanged', 'order:paymentUpdated', 'order:deleted'];
const emptyOrders: Order[] = [];

export function useOrderQueue(
  enabled: boolean,
  fetchOrders: (signal: AbortSignal) => Promise<Order[]>,
  onSuccess?: (orders: Order[]) => void,
) {
  const { socket, isConnected } = useSocket();
  const [snapshot, setSnapshot] = useState<{ orders: Order[]; updatedAt: Date } | null>(null);
  const [hasError, setHasError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const currentRequest = useRef<AbortController | null>(null);
  const refreshQueued = useRef(false);

  const refresh = useCallback(async function refresh(showProgress = true) {
    if (!showProgress && currentRequest.current) {
      refreshQueued.current = true;
      return;
    }

    currentRequest.current?.abort();
    refreshQueued.current = false;
    const request = new AbortController();
    currentRequest.current = request;
    if (showProgress) setIsRefreshing(true);
    const timeout = setTimeout(() => request.abort(), 20_000);

    try {
      const orders = await fetchOrders(request.signal);
      if (currentRequest.current !== request) return;
      setSnapshot({ orders, updatedAt: new Date() });
      setHasError(false);
      onSuccess?.(orders);
    } catch {
      if (currentRequest.current === request) setHasError(true);
    } finally {
      clearTimeout(timeout);
      if (currentRequest.current === request) {
        currentRequest.current = null;
        setIsRefreshing(false);
        if (refreshQueued.current) void refresh(false);
      }
    }
  }, [fetchOrders, onSuccess]);

  useEffect(() => {
    if (!enabled) return;
    void refresh(false);
    return () => {
      const request = currentRequest.current;
      currentRequest.current = null;
      refreshQueued.current = false;
      request?.abort();
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || !socket || !isConnected) return;
    let timer: ReturnType<typeof setTimeout>;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void refresh(false); }, 100);
    };

    for (const event of orderEvents) socket.on(event, scheduleRefresh);
    scheduleRefresh();
    return () => {
      clearTimeout(timer);
      for (const event of orderEvents) socket.off(event, scheduleRefresh);
    };
  }, [enabled, socket, isConnected, refresh]);

  return {
    orders: snapshot?.orders ?? emptyOrders,
    updatedAt: snapshot?.updatedAt ?? null,
    hasError,
    isRefreshing,
    refresh,
  };
}
