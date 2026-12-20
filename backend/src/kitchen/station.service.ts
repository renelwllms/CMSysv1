import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { hashToken, newToken } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';

export const KITCHEN_COOKIE = 'brewpointKitchen';
export const STATION_MS = 90 * 24 * 60 * 60_000;

@Injectable()
export class StationService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.kitchenStation.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, name: true, pairedAt: true, expiresAt: true },
      orderBy: { name: 'asc' },
    });
  }

  async create(name: string, createdBy: string) {
    if (!name.trim()) throw new BadRequestException('Enter a station name');
    const code = randomBytes(6).toString('hex').toUpperCase();
    await this.prisma.kitchenStation.create({
      data: { name: name.trim(), createdBy, codeHash: hashToken(code), expiresAt: new Date(Date.now() + 10 * 60_000) },
    });
    return { code };
  }

  async pair(code: string) {
    const token = newToken();
    const pairedAt = new Date();
    const result = await this.prisma.kitchenStation.updateMany({
      where: {
        codeHash: hashToken(code.trim().toUpperCase()), pairedAt: null,
        revokedAt: null, expiresAt: { gt: pairedAt },
      },
      data: { codeHash: null, deviceHash: hashToken(token), pairedAt, expiresAt: new Date(Date.now() + STATION_MS) },
    });
    if (!result.count) throw new UnauthorizedException('Pairing code is invalid or expired');
    return token;
  }

  async authorize(token?: string) {
    if (!token || !/^[\w-]{43}$/.test(token)) throw new UnauthorizedException('Pair this Kitchen Display');
    const station = await this.prisma.kitchenStation.findFirst({
      where: { deviceHash: hashToken(token), pairedAt: { not: null }, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, name: true, expiresAt: true },
    });
    if (!station) throw new UnauthorizedException('Kitchen Display pairing expired or was revoked');
    return station;
  }

  async revoke(id: string) {
    await this.prisma.kitchenStation.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date(), codeHash: null, deviceHash: null },
    });
  }
}
