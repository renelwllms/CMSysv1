import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { OrdersGateway } from './orders.gateway';

describe('OrdersGateway', () => {
  const jwt = new JwtService({ secret: 'socket-test-secret' });
  const validate = jest.fn(async () => ({ role: UserRole.STAFF }));
  const broadcast = jest.fn();
  const gateway = new OrdersGateway(jwt, { validate } as unknown as JwtStrategy);
  let authorize: (socket: Socket, next: (error?: Error) => void) => Promise<void>;

  beforeEach(() => {
    jest.clearAllMocks();
    const server = {
      emit: broadcast,
      use(middleware: typeof authorize) {
        authorize = middleware;
      },
    } as unknown as Server;
    gateway.server = server;
    gateway.afterInit(server);
  });

  it('requires a valid access cookie from an allowed origin', async () => {
    const token = jwt.sign({ sub: 'staff' }, { expiresIn: '1m' });
    const next = jest.fn();
    const socket = (origin: string, cookie?: string) =>
      ({ handshake: { headers: { origin, cookie } }, data: {} }) as Socket;

    await authorize(socket('http://localhost:3000'), next);
    await authorize(socket('https://untrusted.example', `accessToken=${token}`), next);
    expect(next.mock.calls[0][0]).toEqual(new Error('Unauthorized'));
    expect(next.mock.calls[1][0]).toEqual(new Error('Unauthorized'));
    expect(validate).not.toHaveBeenCalled();

    const allowed = socket('http://localhost:3000', `accessToken=${token}`);
    await authorize(allowed, next);
    expect(next).toHaveBeenLastCalledWith();
    expect(validate).toHaveBeenCalledWith(expect.objectContaining({ sub: 'staff' }));
    expect(allowed.data.expiresAt).toBeGreaterThan(Date.now());
  });

  it('emits an order ID without broadcasting customer details', () => {
    gateway.emitOrderCreated({
      id: 'order-id',
      orderNumber: 'ORD-1',
      customerName: 'Customer',
      customerPhone: '12345',
    });
    expect(broadcast).toHaveBeenCalledWith('order:created', { id: 'order-id' });
  });
});
