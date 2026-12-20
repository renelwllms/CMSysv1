import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import type { Socket } from 'socket.io-client';
import type { Order } from '@/types';

const orderEvents = ['order:created', 'order:statusChanged', 'order:paymentUpdated', 'order:deleted'];
const kitchenEvents = ['kitchen:changed'];
const emptyOrders: never[] = [];

export function useOrderQueue<T = Order>(
  enabled: boolean,
  fetchOrders: (signal: AbortSignal) => Promise<T[]>,
  onSuccess?: (orders: T[]) => void,
  station?: { socket: Socket | null; connected: boolean },
) {
  const staffSocket = useSocket();
  const socket = station ? station.socket : staffSocket.socket;
  const isConnected = station ? station.connected : staffSocket.isConnected;
  const pollOffline = Boolean(station);
  const events = station ? kitchenEvents : orderEvents;
  const [snapshot, setSnapshot] = useState<{ orders: T[]; updatedAt: Date } | null>(null);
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

    for (const event of events) socket.on(event, scheduleRefresh);
    scheduleRefresh();
    return () => {
      clearTimeout(timer);
      for (const event of events) socket.off(event, scheduleRefresh);
    };
  }, [enabled, socket, isConnected, refresh, events]);

  useEffect(() => {
    if (!enabled || isConnected || !pollOffline) return;
    const timer = setInterval(() => { void refresh(false); }, 12_000);
    return () => clearInterval(timer);
  }, [enabled, isConnected, pollOffline, refresh]);

  return {
    orders: snapshot?.orders ?? emptyOrders,
    updatedAt: snapshot?.updatedAt ?? null,
    hasError,
    isRefreshing,
    refresh,
  };
}
