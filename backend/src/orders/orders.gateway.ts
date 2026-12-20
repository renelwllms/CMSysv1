import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { JwtPayload, JwtStrategy } from '../auth/strategies/jwt.strategy';

import { KITCHEN_COOKIE, StationService } from '../kitchen/station.service';

const STAFF_ROOM = 'staff-orders';
const KITCHEN_ROOM = 'kitchen-displays';
const WHATSAPP_INBOX_ROOM = 'whatsapp-inbox';
const WHATSAPP_INBOX_ROLES: readonly UserRole[] = [UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF];

@WebSocketGateway({
  namespace: '/',
  cors: {
    origin: (origin, callback) => callback(null, isOrderSocketOriginAllowed(origin)),
    credentials: true,
  },
})
export class OrdersGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private logger: Logger = new Logger('OrdersGateway');

  constructor(
    private jwt: JwtService,
    private jwtStrategy: JwtStrategy,
    @Optional() private stations?: StationService,
  ) {}

  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        if (!isOrderSocketOriginAllowed(client.handshake.headers.origin)) {
          return next(new Error('Unauthorized'));
        }
        const cookies = client.handshake.headers.cookie;
        if (client.handshake.auth?.kitchen === true) {
          if (!this.stations) return next(new Error('Unauthorized'));
          const raw = cookies?.match(new RegExp(`(?:^|;\\s*)${KITCHEN_COOKIE}=([^;]+)`))?.[1];
          const token = raw && decodeURIComponent(raw);
          const station = await this.stations.authorize(token);
          client.data.stationId = station.id;
          client.data.expiresAt = Math.min(station.expiresAt.getTime(), Date.now() + 15 * 60_000);
          client.data.assertActive = () => this.stations!.authorize(token);
        } else {
          const token = cookies?.match(/(?:^|;\s*)accessToken=([^;]+)/)?.[1];
          if (!token) return next(new Error('Unauthorized'));
          const payload = await this.jwt.verifyAsync<JwtPayload & { exp: number }>(
            decodeURIComponent(token), { algorithms: ['HS256'] },
          );
          const user = await this.jwtStrategy.validate(payload);
          if (!Object.values(UserRole).includes(user.role) || !Number.isFinite(payload.exp)) {
            return next(new Error('Unauthorized'));
          }
          client.data.expiresAt = payload.exp * 1000;
          client.data.role = user.role;
          client.data.assertActive = async () => {
            const current = await this.jwtStrategy.validate(payload);
            if (current.role !== user.role) client.disconnect(true);
          };
        }
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
    this.logger.log('WebSocket Gateway initialized on namespace: /');
  }

  handleConnection(client: Socket) {
    if (client.data.stationId) {
      void client.join([KITCHEN_ROOM, `kitchen-station:${client.data.stationId}`]);
    } else {
      const rooms = [STAFF_ROOM];
      if (WHATSAPP_INBOX_ROLES.includes(client.data.role)) rooms.push(WHATSAPP_INBOX_ROOM);
      void client.join(rooms);
    }
    const expiresIn = client.data.expiresAt - Date.now();
    const expiryTimer = setTimeout(() => client.disconnect(true), expiresIn);
    const authTimer = setInterval(() => {
      void client.data.assertActive().catch(() => client.disconnect(true));
    }, 10_000);
    client.once('disconnect', () => {
      clearTimeout(expiryTimer);
      clearInterval(authTimer);
    });
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  disconnectKitchenStation(id: string) {
    this.server.in(`kitchen-station:${id}`).disconnectSockets(true);
  }

  emitWhatsAppInboxChanged(incoming = false) {
    const inbox = this.server.to(WHATSAPP_INBOX_ROOM);
    inbox.emit('whatsapp:inboxChanged');
    if (incoming) inbox.emit('whatsapp:incoming');
  }

  emitCheckoutAlert() {
    this.server?.to(STAFF_ROOM).emit('checkout:alert');
  }

  // Emit order created event
  emitOrderCreated(order: any) {
    this.server?.to(STAFF_ROOM).emit('order:created', { id: order.id });
    this.server?.to(KITCHEN_ROOM).emit('kitchen:changed');
    this.logger.log(`Order created event emitted: ${order.orderNumber}`);
  }

  // Emit order updated event
  emitOrderUpdated(order: any) {
    this.server?.to(STAFF_ROOM).emit('order:updated', { id: order.id });
    this.server?.to(KITCHEN_ROOM).emit('kitchen:changed');
    this.logger.log(`Order updated event emitted: ${order.orderNumber}`);
  }

  // Emit order status changed event
  emitOrderStatusChanged(order: any) {
    this.server?.to(STAFF_ROOM).emit('order:statusChanged', { id: order.id });
    this.server?.to(KITCHEN_ROOM).emit('kitchen:changed');
    this.logger.log(`Order status changed event emitted: ${order.orderNumber}`);
  }

  // Emit order payment updated event
  emitOrderPaymentUpdated(order: any) {
    this.server?.to(STAFF_ROOM).emit('order:paymentUpdated', { id: order.id });
    this.server?.to(KITCHEN_ROOM).emit('kitchen:changed');
    this.logger.log(`Order payment updated event emitted: ${order.orderNumber}`);
  }

  // Emit order deleted event
  emitOrderDeleted(orderId: string) {
    this.server?.to(STAFF_ROOM).emit('order:deleted', orderId);
    this.server?.to(KITCHEN_ROOM).emit('kitchen:changed');
    this.logger.log(`Order deleted event emitted: ${orderId}`);
  }
}

function isOrderSocketOriginAllowed(origin?: string) {
  if (!origin) return true;
  return [
    'http://localhost:3000',
    'http://localhost:3001',
    'https://cms.edgepoint.co.nz',
    process.env.FRONTEND_URL,
  ].includes(origin);
}
