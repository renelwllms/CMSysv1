import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { JwtPayload, JwtStrategy } from '../auth/strategies/jwt.strategy';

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
  ) {}

  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        if (!isOrderSocketOriginAllowed(client.handshake.headers.origin)) {
          return next(new Error('Unauthorized'));
        }
        const token = client.handshake.headers.cookie
          ?.match(/(?:^|;\s*)accessToken=([^;]+)/)?.[1];
        if (!token) return next(new Error('Unauthorized'));
        const payload = await this.jwt.verifyAsync<JwtPayload & { exp: number }>(
          decodeURIComponent(token),
        );
        const user = await this.jwtStrategy.validate(payload);
        if (!Object.values(UserRole).includes(user.role) || !Number.isFinite(payload.exp)) {
          return next(new Error('Unauthorized'));
        }
        client.data.expiresAt = payload.exp * 1000;
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
    this.logger.log('WebSocket Gateway initialized on namespace: /');
  }

  handleConnection(client: Socket) {
    const expiresIn = client.data.expiresAt - Date.now();
    const expiryTimer = setTimeout(() => client.disconnect(true), Math.min(expiresIn, 2_147_483_647));
    client.once('disconnect', () => clearTimeout(expiryTimer));
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  // Emit order created event
  emitOrderCreated(order: any) {
    this.server.emit('order:created', { id: order.id });
    this.logger.log(`Order created event emitted: ${order.orderNumber}`);
  }

  // Emit order updated event
  emitOrderUpdated(order: any) {
    this.server.emit('order:updated', { id: order.id });
    this.logger.log(`Order updated event emitted: ${order.orderNumber}`);
  }

  // Emit order status changed event
  emitOrderStatusChanged(order: any) {
    this.server.emit('order:statusChanged', { id: order.id });
    this.logger.log(`Order status changed event emitted: ${order.orderNumber}`);
  }

  // Emit order payment updated event
  emitOrderPaymentUpdated(order: any) {
    this.server.emit('order:paymentUpdated', { id: order.id });
    this.logger.log(`Order payment updated event emitted: ${order.orderNumber}`);
  }

  // Emit order deleted event
  emitOrderDeleted(orderId: string) {
    this.server.emit('order:deleted', orderId);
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
