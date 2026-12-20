import { useCallback, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { io, Socket } from 'socket.io-client';
import { kitchenStations, type KitchenStation } from '@/services/kitchen-stations.service';

export function useKitchenStation(enabled: boolean) {
  const [station, setStation] = useState<KitchenStation | null>();
  const [connectionError, setConnectionError] = useState(false);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);

  const check = useCallback(async () => {
    try {
      const active = await kitchenStations.session();
      setStation(active);
      setConnectionError(false);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 401) {
        setStation(null);
        setConnectionError(false);
      } else {
        setConnectionError(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void check();
    const timer = setInterval(() => { void check(); }, 15_000);
    return () => clearInterval(timer);
  }, [enabled, check]);

  const active = Boolean(station);
  useEffect(() => {
    if (!enabled || !active) return;
    const base = process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL?.replace(/\/api\/?$/, '') || 'http://localhost:4000';
    const client = io(base, {
      auth: { kitchen: true }, withCredentials: true,
      forceNew: true, transports: ['websocket', 'polling'],
    });
    let timer: ReturnType<typeof setTimeout>;
    client.on('connect', () => setConnected(true));
    client.on('disconnect', reason => {
      setConnected(false);
      if (reason === 'io server disconnect') timer = setTimeout(() => client.connect(), 1500);
    });
    client.on('connect_error', error => {
      setConnected(false);
      if (error.message === 'Unauthorized') {
        void check();
        clearTimeout(timer);
        timer = setTimeout(() => client.connect(), 5000);
      }
    });
    setSocket(client);
    return () => {
      clearTimeout(timer);
      client.removeAllListeners();
      client.disconnect();
      setConnected(false);
      setSocket(null);
    };
  }, [enabled, active, check]);

  return { station, socket, connected, connectionError, check };
}
