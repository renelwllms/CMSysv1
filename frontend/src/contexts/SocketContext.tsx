'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { authService } from '@/services/auth.service';

interface SocketContextType {
  socket: Socket | null;
  isConnected: boolean;
}

const SocketContext = createContext<SocketContextType>({
  socket: null,
  isConnected: false,
});

export const useSocket = () => useContext(SocketContext);

interface SocketProviderProps {
  children: React.ReactNode;
}

export const SocketProvider: React.FC<SocketProviderProps> = ({ children }) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    // Initialize socket connection
    const socketInstance = io(process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000', {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
      autoConnect: true,
      withCredentials: true,
    });

    let disposed = false;
    let attemptedRefresh = false;
    const renewConnection = async () => {
      if (disposed || attemptedRefresh) return;
      attemptedRefresh = true;
      try {
        const session = await authService.refresh();
        if (!disposed && session.user) socketInstance.connect();
      } catch {
        setIsConnected(false);
      }
    };
    socketInstance.on('connect', () => {
      attemptedRefresh = false;
      console.log('Socket connected:', socketInstance.id);
      setIsConnected(true);
    });

    socketInstance.on('disconnect', (reason) => {
      console.log('Socket disconnected');
      setIsConnected(false);
      if (reason === 'io server disconnect') void renewConnection();
    });

    socketInstance.on('connect_error', (error) => {
      console.error('Socket connection error:', error);
      if (error.message === 'Unauthorized') void renewConnection();
    });

    setSocket(socketInstance);

    return () => {
      disposed = true;
      socketInstance.disconnect();
      setSocket(null);
    };
  }, [user]);

  return (
    <SocketContext.Provider value={{ socket, isConnected }}>
      {children}
    </SocketContext.Provider>
  );
};
