import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, HttpException, HttpStatus,
  Injectable, Logger, Post, Req, Res, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { SkipThrottle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../auth/auth.service';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

class ContactRequestDto {
  @IsIn(['demo', 'contact'])
  kind: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  phone?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  company?: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(3000)
  message: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  token: string;
}

async function consume(db: Prisma.TransactionClient, scope: string, value: string, limit: number, ms: number, res: Response) {
  const key = hashToken(`${scope}:${value}`);
  const now = new Date();
  const until = new Date(now.getTime() + ms);
  const saved = await db.$queryRaw<{ count: number; expiresAt: Date }[]>`
    INSERT INTO "ContactRateLimit" ("key", "count", "expiresAt") VALUES (${key}, 1, ${until})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "ContactRateLimit"."expiresAt" <= ${now} THEN 1
        ELSE LEAST("ContactRateLimit"."count" + 1, ${limit + 1}) END,
      "expiresAt" = CASE WHEN "ContactRateLimit"."expiresAt" <= ${now} THEN ${until}
        ELSE "ContactRateLimit"."expiresAt" END
    RETURNING "count", "expiresAt"
  `;
  if (saved[0].count > limit) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((saved[0].expiresAt.getTime() - Date.now()) / 1000))));
    throw new HttpException('Too many requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }
}

@Injectable()
export class ContactRateGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    await consume(this.prisma, 'ip', req.ip ?? req.socket.remoteAddress ?? 'unknown',
      10, 15 * 60_000, http.getResponse<Response>());
    return true;
  }
}

@Controller('contact/requests')
export class ContactController {
  private readonly logger = new Logger(ContactController.name);

  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  @Post()
  @SkipThrottle()
  @UseGuards(ContactRateGuard)
  async submit(@Body() dto: ContactRequestDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const secret = this.config.get<string>('TURNSTILE_SECRET_KEY');
    const expectedHostname = this.config.get<string>('TURNSTILE_HOSTNAME');
    if (!secret || !expectedHostname || !this.mailConfiguration()) {
      throw new ServiceUnavailableException('Please email support@edgepoint.co.nz to send your request.');
    }

    const verified = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response: dto.token, ...(req.ip ? { remoteip: req.ip } : {}) }),
      signal: AbortSignal.timeout(6000),
    }).then(async response => response.ok ? response.json() : null).catch(() => null);
    if (!verified) throw new ServiceUnavailableException('Verification is unavailable. Please try again.');
    if (!verified.success || verified.hostname !== expectedHostname || verified.action !== 'contact_request') {
      throw new BadRequestException('Please complete the verification again.');
    }

    const { kind, name, phone, company, message } = dto;
    const email = dto.email.toLowerCase();
    await this.prisma.$transaction(async tx => {
      await consume(tx, 'email', email, 3, 60 * 60_000, res);
      await tx.contactRequest.create({ data: { kind, name, email, phone, company, message } });
    });
    return { accepted: true };
  }

  @Cron('*/30 * * * * *')
  async sendPending() {
    const mail = this.mailConfiguration();
    if (!mail) return;
    const now = new Date();
    const pending = await this.prisma.contactRequest.findMany({
      where: { sentAt: null, nextAttempt: { lte: now } },
      orderBy: { nextAttempt: 'asc' },
      take: 10,
    });
    for (const item of pending) {
      const claimed = await this.prisma.contactRequest.updateMany({
        where: { id: item.id, sentAt: null, nextAttempt: { lte: now } },
        data: { attempts: { increment: 1 }, nextAttempt: new Date(Date.now() + Math.min(60, 2 ** Math.min(6, item.attempts)) * 60_000) },
      });
      if (!claimed.count) continue;
      try {
        const result = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mail.apiKey}`, 'Content-Type': 'application/json',
            'Idempotency-Key': `brewpoint-contact/${item.id}`,
          },
          body: JSON.stringify({
            from: mail.from, to: ['support@edgepoint.co.nz'], reply_to: item.email,
            subject: item.kind === 'demo' ? 'BrewPoint demo request' : 'BrewPoint contact request',
            text: [
              `Name: ${item.name}`, `Email: ${item.email}`, item.phone && `Phone: ${item.phone}`,
              item.company && `Business: ${item.company}`, '', item.message,
            ].filter(line => line !== null).join('\n'),
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!result.ok) throw new Error(`HTTP ${result.status}`);
        await this.prisma.contactRequest.update({ where: { id: item.id }, data: { sentAt: new Date() } });
      } catch {
        this.logger.warn(`Contact request ${item.id} could not be emailed. It remains queued.`);
      }
    }
  }

  @Cron('23 * * * *')
  async cleanLimits() {
    await this.prisma.contactRateLimit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  }

  private mailConfiguration() {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    const from = this.config.get<string>('CONTACT_MAIL_FROM');
    return apiKey && from ? { apiKey, from } : null;
  }
}
