import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Prisma, User } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import * as QRCode from 'qrcode';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { matchTotp, openTotp, sealTotp, totpSecret } from './totp';

export const ACCESS_SECONDS = 15 * 60;
export const SHIFT_MS = 12 * 60 * 60_000;
export const TRUST_MS = 30 * 24 * 60 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const legacyAccount = /^(?:demo-)?(?:admin|manager|staff|kitchen)@cafe\.com$/i;
const profile = { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true, updatedAt: true } as const;

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const canSignIn = (user: Pick<User, 'isActive' | 'isDemo' | 'email'>) =>
  user.isActive && !user.isDemo && !legacyAccount.test(user.email);

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    if (Buffer.byteLength(dto.password) > 72 || !dto.fullName.trim()) throw new BadRequestException('Enter a valid name and password');
    if (legacyAccount.test(email)) throw new ConflictException('Use a named staff email address');
    if (await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })) {
      throw new ConflictException('User with this email already exists');
    }
    const user = await this.prisma.user.create({
      data: { email, password: await bcrypt.hash(dto.password, 12), fullName: dto.fullName.trim(), role: dto.role },
      select: profile,
    });
    return { message: 'User registered successfully', user };
  }

  async login(dto: LoginDto, browserToken?: string) {
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: dto.email.trim(), mode: 'insensitive' } },
    });
    if (!user || !canSignIn(user) || !await bcrypt.compare(dto.password, user.password)) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (browserToken && /^[\w-]{43}$/.test(browserToken) && user.totpSecret) {
      const trust = await this.prisma.authGrant.findFirst({
        where: { id: this.browserId(user.id, browserToken), userId: user.id, kind: 'browser', expiresAt: { gt: new Date() } },
      });
      if (trust) return this.createSession(this.prisma, user, false);
    }

    const key = this.encryptionKey();
    const challengeToken = newToken();
    const secret = user.totpSecret ? null : totpSecret();
    const qrCode = secret ? await QRCode.toDataURL(
      `otpauth://totp/BrewPoint:${encodeURIComponent(user.email)}?secret=${secret}&issuer=BrewPoint&algorithm=SHA1&digits=6&period=30`,
      { errorCorrectionLevel: 'M' },
    ) : undefined;
    await this.prisma.authGrant.create({
      data: {
        id: hashToken(challengeToken), userId: user.id, kind: 'challenge',
        expiresAt: new Date(Date.now() + CHALLENGE_MS), secret: secret && sealTotp(secret, key),
      },
    });
    return { challengeToken, challenge: secret ? { type: 'setup' as const, secret, qrCode } : { type: 'verify' as const } };
  }

  async verify(token: string | undefined, code: string, remember: boolean, existingBrowser?: string) {
    if (!token) throw new UnauthorizedException('Sign in again to start a new verification');
    const id = hashToken(token);
    const active = { id, kind: 'challenge', expiresAt: { gt: new Date() } };
    const attempt = await this.prisma.authGrant.updateMany({
      where: { ...active, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } },
    });
    if (!attempt.count) throw new UnauthorizedException('Verification expired. Sign in again.');
    return this.prisma.$transaction(async tx => {
      const grant = await tx.authGrant.findFirst({ where: active, include: { user: true } });
      if (!grant || !canSignIn(grant.user)) throw new UnauthorizedException('Verification expired');
      const { user } = grant;
      const sealed = user.totpSecret ?? grant.secret;
      if (!sealed || Boolean(user.totpSecret) === Boolean(grant.secret)) {
        throw new UnauthorizedException('Sign in again to start a new verification');
      }
      const counter = matchTotp(openTotp(sealed, this.encryptionKey()), code);
      const recovery = !grant.secret && counter === null ? this.recoveryHash(user.id, code) : null;
      if (counter === null && (!recovery || !user.recoveryCodes.includes(recovery))) {
        throw new UnauthorizedException('Invalid authenticator or recovery code');
      }
      const used = await tx.authGrant.deleteMany({ where: active });
      if (!used.count) throw new UnauthorizedException('Verification expired');
      const recoveryCodes = grant.secret
        ? Array.from({ length: 10 }, () => randomBytes(12).toString('hex'))
        : undefined;
      const changed = await tx.user.updateMany({
        where: {
          id: user.id, isActive: true, isDemo: false, totpSecret: user.totpSecret,
          ...(counter !== null ? { OR: [{ totpCounter: null }, { totpCounter: { lt: counter } }] }
            : { recoveryCodes: { equals: user.recoveryCodes } }),
        },
        data: {
          totpSecret: sealed,
          ...(counter !== null ? { totpCounter: counter } : {}),
          ...(recoveryCodes ? { recoveryCodes: recoveryCodes.map(value => this.recoveryHash(user.id, value)) }
            : recovery ? { recoveryCodes: user.recoveryCodes.filter(value => value !== recovery) } : {}),
        },
      });
      if (!changed.count) throw new UnauthorizedException('That code was already used. Enter a new code.');
      const session = await this.createSession(tx, user, counter !== null);
      const browserToken = remember && counter !== null
        ? existingBrowser && /^[\w-]{43}$/.test(existingBrowser) ? existingBrowser : newToken()
        : undefined;
      if (browserToken) {
        const id = this.browserId(user.id, browserToken);
        const expiresAt = new Date(Date.now() + TRUST_MS);
        await tx.authGrant.upsert({
          where: { id },
          create: { id, userId: user.id, kind: 'browser', expiresAt },
          update: { expiresAt },
        });
      }
      return { ...session, browserToken, recoveryCodes };
    });
  }

  async refresh(token: string) {
    const grant = await this.prisma.authGrant.findFirst({
      where: { id: hashToken(token), kind: 'session', expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!grant || !canSignIn(grant.user)) throw new UnauthorizedException('Session expired');
    return this.sessionResponse(grant.user, grant.id, token, grant.expiresAt);
  }

  async logout(token?: string, challenge?: string) {
    const ids = [token, challenge].filter((value): value is string => !!value).map(hashToken);
    await this.prisma.authGrant.deleteMany({ where: { id: { in: ids }, kind: { in: ['session', 'challenge'] } } });
  }

  async refreshFactor(userId: string, sid: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.totpSecret || !canSignIn(user)) throw new UnauthorizedException();
    const counter = matchTotp(openTotp(user.totpSecret, this.encryptionKey()), code);
    if (counter === null) throw new UnauthorizedException('Enter a valid authenticator code');
    await this.prisma.$transaction(async tx => {
      const changed = await tx.user.updateMany({
        where: { id: user.id, totpSecret: user.totpSecret, OR: [{ totpCounter: null }, { totpCounter: { lt: counter } }] },
        data: { totpCounter: counter },
      });
      if (!changed.count) throw new UnauthorizedException('Wait for the next authenticator code');
      const grant = await tx.authGrant.updateMany({
        where: { id: sid, userId, kind: 'session', expiresAt: { gt: new Date() } },
        data: { freshUntil: new Date(Date.now() + CHALLENGE_MS) },
      });
      if (!grant.count) throw new UnauthorizedException('Session expired');
    });
  }

  async requireFresh(sid: string) {
    const now = new Date();
    const grant = await this.prisma.authGrant.findFirst({
      where: { id: sid, kind: 'session', expiresAt: { gt: now }, freshUntil: { gt: now } },
    });
    if (!grant) throw new ForbiddenException('Verify your authenticator in Settings before continuing.');
  }

  async revokeBrowsers(userId: string) {
    await this.prisma.authGrant.deleteMany({ where: { userId, kind: 'browser' } });
  }

  async listStaff() {
    const users = await this.prisma.user.findMany({
      select: { ...profile, isDemo: true }, orderBy: { email: 'asc' },
    });
    return users.filter(user => !user.isDemo && !legacyAccount.test(user.email));
  }

  async resetFactor(userId: string, temporaryPassword: string) {
    if (Buffer.byteLength(temporaryPassword) > 72) throw new BadRequestException('Password exceeds 72 bytes');
    const password = await bcrypt.hash(temporaryPassword, 12);
    await this.prisma.$transaction([
      this.prisma.authGrant.deleteMany({ where: { userId } }),
      this.prisma.user.updateMany({
        where: { id: userId, isDemo: false },
        data: { password, totpSecret: null, totpCounter: null, recoveryCodes: [] },
      }),
    ]);
  }

  async disableStaff(id: string) {
    await this.prisma.$transaction([
      this.prisma.user.updateMany({ where: { id }, data: { isActive: false } }),
      this.prisma.authGrant.deleteMany({ where: { userId: id } }),
    ]);
  }

  async getProfile(userId: string) {
    return this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: profile });
  }

  @Cron('17 * * * *')
  async removeExpiredGrants() {
    await this.prisma.authGrant.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  }

  private async createSession(db: Prisma.TransactionClient, user: User, fresh: boolean) {
    const token = newToken();
    const id = hashToken(token);
    const expiresAt = new Date(Date.now() + SHIFT_MS);
    await db.authGrant.create({
      data: { id, userId: user.id, kind: 'session', expiresAt, freshUntil: fresh ? new Date(Date.now() + CHALLENGE_MS) : null },
    });
    return this.sessionResponse(user, id, token, expiresAt);
  }

  private sessionResponse(user: User, sid: string, refreshToken: string, expiresAt: Date) {
    const remaining = expiresAt.getTime() - Date.now();
    const accessToken = this.jwt.sign({ sub: user.id, sid, kind: 'staff' }, {
      expiresIn: Math.max(1, Math.min(ACCESS_SECONDS, Math.ceil(remaining / 1000))),
    });
    return { accessToken, refreshToken, remaining, user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role } };
  }

  private encryptionKey() {
    const hex = this.config.get<string>('AUTH_MFA_ENCRYPTION_KEY') ?? '';
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new ServiceUnavailableException('Staff verification is unavailable. Contact your administrator.');
    return Buffer.from(hex, 'hex');
  }

  private browserId(userId: string, browserToken: string) {
    return hashToken(`browser:${userId}:${browserToken}`);
  }

  private recoveryHash(userId: string, code: string) {
    return hashToken(`${userId}:${code.toLowerCase()}`);
  }
}
