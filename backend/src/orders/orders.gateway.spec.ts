import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { StationService } from '../kitchen/station.service';
import { OrdersGateway } from './orders.gateway';

describe('OrdersGateway', () => {
  const jwt = new JwtService({ secret: 'socket-test-secret' });
  const validate = jest.fn(async () => ({ role: UserRole.STAFF }));
  const broadcast = jest.fn();
  const to = jest.fn(() => ({ emit: broadcast }));
  const authorizeStation = jest.fn(async (token?: string) => {
    if (token !== 'kiosk-token') throw new Error('Revoked');
    return { id: 'kiosk', expiresAt: new Date(Date.now() + 86_400_000) };
  });
  const gateway = new OrdersGateway(jwt, { validate } as unknown as JwtStrategy,
    { authorize: authorizeStation } as unknown as StationService);
  let authorize: (socket: Socket, next: (error?: Error) => void) => Promise<void>;

  beforeEach(() => {
    jest.clearAllMocks();
    const server = {
      to,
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

  it('revalidates kiosk credentials on every connection without accepting staff credentials in that mode', async () => {
    const next = jest.fn();
    const socket = {
      handshake: { auth: { kitchen: true }, headers: {
        origin: 'http://localhost:3000', cookie: 'accessToken=staff-token; brewpointKitchen=kiosk-token',
      } },
      data: {},
    } as unknown as Socket;
    await authorize(socket, next);
    await authorize(socket, next);
    expect(authorizeStation).toHaveBeenCalledTimes(2);
    expect(validate).not.toHaveBeenCalled();
    expect(socket.data.stationId).toBe('kiosk');
    expect(next.mock.calls).toEqual([[], []]);
    socket.handshake.headers.cookie = 'accessToken=staff-token';
    await authorize(socket, next);
    expect(next).toHaveBeenLastCalledWith(new Error('Unauthorized'));
  });

  it('emits an order ID without broadcasting customer details', () => {
    gateway.emitOrderCreated({
      id: 'order-id',
      orderNumber: 'ORD-1',
      customerName: 'Customer',
      customerPhone: '12345',
    });
    expect(broadcast).toHaveBeenCalledWith('order:created', { id: 'order-id' });
    expect(broadcast).toHaveBeenCalledWith('kitchen:changed');
    expect(to.mock.calls).toEqual([['staff-orders'], ['kitchen-displays']]);
  });

  it.each([
    [UserRole.ADMIN, undefined, ['staff-orders', 'whatsapp-inbox']],
    [UserRole.MANAGER, undefined, ['staff-orders', 'whatsapp-inbox']],
    [UserRole.STAFF, undefined, ['staff-orders', 'whatsapp-inbox']],
    [UserRole.KITCHEN, undefined, ['staff-orders']],
    [undefined, 'kiosk', ['kitchen-displays', 'kitchen-station:kiosk']],
  ])('joins the right rooms for role %s and station %s', (role, stationId, rooms) => {
    const join = jest.fn();
    const once = jest.fn();
    const socket = { data: { role, stationId, expiresAt: Date.now() + 60_000 }, join, once };
    gateway.handleConnection(socket as unknown as Socket);
    once.mock.calls[0][1]();
    expect(join).toHaveBeenCalledWith(rooms);
  });

  it('signals a WhatsApp inbox change without including message or customer data', () => {
    gateway.emitWhatsAppInboxChanged();
    expect(to.mock.calls).toEqual([['whatsapp-inbox']]);
    expect(broadcast.mock.calls).toEqual([['whatsapp:inboxChanged']]);
  });

  it('adds a staff notification for incoming WhatsApp messages', () => {
    gateway.emitWhatsAppInboxChanged(true);
    expect(to.mock.calls).toEqual([['whatsapp-inbox']]);
    expect(broadcast.mock.calls).toEqual([['whatsapp:inboxChanged'], ['whatsapp:incoming']]);
  });
});
