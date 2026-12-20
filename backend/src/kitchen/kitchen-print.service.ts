import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { hashToken, newToken } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { printerLogo } from './branding';
import { Destination, renderReceiptTicket, renderKitchenTicket, ticketDetails } from './kitchen-ticket';

type Result = 'PRINTED' | 'RETRY' | 'REVIEW';
const MAX_ATTEMPTS = 8;

@Injectable()
export class KitchenPrintService {
  constructor(private readonly prisma: PrismaService) {}

  async status(destination: Destination = 'KITCHEN') {
    const printer = await this.prisma.kitchenPrinter.findUnique({ where: { destination } });
    const jobs = await this.prisma.kitchenPrintJob.findMany({
      where: { destination },
      select: {
        destination: true, ticketType: true, id: true, orderId: true, kind: true, state: true, createdAt: true,
        order: { select: { orderNumber: true } },
      },
      take: 25, orderBy: { createdAt: 'desc' },
    });
    return {
      destination, enabled: printer?.enabled ?? false, configured: Boolean(printer?.agentHash),
      lastSeenAt: printer?.lastSeenAt, testedAt: printer?.testedAt, jobs,
    };
  }

  async provision(destination: Destination = 'KITCHEN') {
    const credential = newToken();
    const data = { agentHash: hashToken(credential), enabled: false, lastSeenAt: null, testedAt: null };
    await this.prisma.$transaction(async tx => {
      await tx.kitchenPrinter.upsert({ where: { destination }, create: { id: destination === 'KITCHEN' ? 1 : 2, destination, ...data }, update: data });
      await tx.kitchenPrintJob.updateMany({ where: { destination, state: 'QUEUED' }, data: { state: 'CANCELLED' } });
      await tx.kitchenPrintJob.updateMany({ where: { destination, state: 'CLAIMED' }, data: { state: 'REVIEW' } });
    });
    return { credential };
  }

  async setEnabled(enabled: boolean, physicalTestConfirmed: boolean, destination: Destination = 'KITCHEN') {
    await this.prisma.$transaction(async tx => {
      if (enabled) {
        const changed = await tx.kitchenPrinter.updateMany({
          where: { destination, testedAt: { not: null }, agentHash: { not: null } }, data: { enabled: true },
        });
        if (!physicalTestConfirmed || !changed.count) {
          throw new ConflictException('Print a test ticket and confirm it at the printer first.');
        }
        return;
      }
      await tx.kitchenPrinter.updateMany({ where: { destination }, data: { enabled: false } });
      await tx.kitchenPrintJob.updateMany({ where: { destination, state: 'QUEUED' }, data: { state: 'CANCELLED' } });
    });
    return { enabled };
  }

  async test(userId: string, destination: Destination = 'KITCHEN') {
    return this.prisma.$transaction(async tx => {
      const printer = await tx.kitchenPrinter.findUnique({ where: { destination } });
      if (!printer?.agentHash) throw new ConflictException('Set up the print service first.');
      const job = await tx.kitchenPrintJob.create({
        data: { destination, ticketType: 'TEST', kind: 'TEST', ticket: 'BREWPOINT\n' + destination + ' PRINTER TEST\n\nIf you can read this, the printer received the test ticket.', requestedBy: userId },
        select: { id: true },
      });
      return job;
    });
  }

  async reprint(orderNumber: string, userId: string, destination: Destination = 'KITCHEN') {
    return this.prisma.$transaction(async tx => {
      const printer = await tx.kitchenPrinter.findUnique({ where: { destination } });
      if (!printer?.enabled) throw new ConflictException('Turn on printing first.');
      const order = await tx.order.findUnique({ where: { orderNumber: orderNumber.trim() }, include: { ...ticketDetails, payments: { where: { status: 'PAID' }, orderBy: { paidAt: 'desc' }, take: 1 } } });
      const receipt = destination === 'RECEPTION';
      if (!order || (receipt ? order.paymentStatus !== 'PAID' : !order.kitchenEnteredAt)) throw new NotFoundException('Order unavailable for reprint');
      const ticket = receipt ? await renderReceiptTicket(tx, order, order.payments[0]?.paymentMethod ?? '', true)
        : renderKitchenTicket(order, true);
      return tx.kitchenPrintJob.create({
        data: { orderId: order.id, kind: 'REPRINT', ticket, destination, ticketType: receipt ? 'RECEIPT' : 'PREPARATION', requestedBy: userId },
        select: { id: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async claim(authorization?: string) {
    return this.prisma.$transaction(async tx => {
      const printer = await this.authenticate(tx, authorization);
      const now = new Date();
      const jobs = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "KitchenPrintJob"
        WHERE destination = ${printer.destination} AND state = 'QUEUED' AND "availableAt" <= ${now}
          AND (${printer.enabled} OR kind = 'TEST')
        ORDER BY "createdAt" ASC LIMIT 1 FOR UPDATE SKIP LOCKED
      `;
      if (!jobs.length) return { job: null };
      const claimToken = newToken();
      const job = await tx.kitchenPrintJob.update({
        where: { id: jobs[0].id },
        data: {
          state: 'CLAIMED', claimHash: hashToken(claimToken),
          attempts: { increment: 1 }, leaseUntil: new Date(Date.now() + 60_000),
        },
        select: { id: true, ticket: true, destination: true, ticketType: true },
      });
      const business = await tx.settings.findFirst({ select: { logoUrl: true } });
      return { job: { ...job, claimToken, logo: await printerLogo(business?.logoUrl) } };
    });
  }

  async result(id: string, claimToken: string, result: Result, authorization?: string) {
    await this.prisma.$transaction(async tx => {
      const printer = await this.authenticate(tx, authorization);
      const claimHash = hashToken(claimToken);
      const job = await tx.kitchenPrintJob.findFirst({ where: { id, claimHash, destination: printer.destination } });
      if (!job) throw new NotFoundException('Print claim expired');
      if (job.state !== 'CLAIMED') {
        if (job.state === 'REVIEW' && result === 'PRINTED') {
          await tx.kitchenPrintJob.updateMany({
            where: { id, claimHash, state: 'REVIEW' }, data: { state: 'PRINTED', leaseUntil: null },
          });
          if (job.kind === 'TEST') await tx.kitchenPrinter.updateMany({ where: { id: printer.id }, data: { testedAt: new Date() } });
        }
        return;
      }
      const state = result !== 'RETRY' ? result
        : !printer.enabled && job.kind !== 'TEST' ? 'CANCELLED'
        : job.attempts >= MAX_ATTEMPTS ? 'REVIEW'
        : 'QUEUED';
      const changed = await tx.kitchenPrintJob.updateMany({
        where: { id, claimHash, state: 'CLAIMED' },
        data: {
          state, leaseUntil: null,
          availableAt: new Date(Date.now() + Math.min(120_000, 2 ** job.attempts * 1000)),
        },
      });
      if (!changed.count) throw new BadRequestException('Print claim is no longer active');
      if (job.kind === 'TEST' && state === 'PRINTED') {
        await tx.kitchenPrinter.updateMany({ where: { id: printer.id }, data: { testedAt: new Date() } });
      }
    });
    return { recorded: true };
  }

  @Cron('*/30 * * * * *')
  async expireClaims() {
    await this.prisma.kitchenPrintJob.updateMany({
      where: { state: 'CLAIMED', leaseUntil: { lt: new Date() } },
      data: { state: 'REVIEW', leaseUntil: null },
    });
  }

  private async authenticate(tx: Prisma.TransactionClient, authorization?: string) {
    const token = /^Bearer ([\w-]{43})$/.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    const agentHash = hashToken(token);
    const seen = await tx.kitchenPrinter.updateMany({
      where: { agentHash }, data: { lastSeenAt: new Date() },
    });
    if (!seen.count) throw new UnauthorizedException();
    const printer = await tx.kitchenPrinter.findFirst({ where: { agentHash } });
    if (!printer) throw new UnauthorizedException();
    return printer;
  }
}
