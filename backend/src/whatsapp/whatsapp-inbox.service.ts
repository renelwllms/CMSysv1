import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WhatsAppMessageDirection } from '@prisma/client';
import { OrdersGateway } from '../orders/orders.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { parseWhatsAppWebhook, replyExpiresAt, type IncomingWhatsAppMessage } from './whatsapp-inbox-payload';
import { WhatsappService } from './whatsapp.service';
import { WhatsAppSendException } from './whatsapp-send.exception';

type Sender = { phoneNumberId: string; businessAccountId: string };
const messageSelect = {
  id: true, direction: true, kind: true, state: true, body: true, occurredAt: true,
} satisfies Prisma.WhatsAppInboxMessageSelect;
const latestFirst = [{ occurredAt: 'desc' }, { id: 'desc' }] satisfies Prisma.WhatsAppInboxMessageOrderByWithRelationInput[];
const batchSize = 50;

@Injectable()
export class WhatsappInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsappService,
    private readonly gateway: OrdersGateway,
  ) {}

  private async sender(): Promise<(Sender & { enabled: boolean }) | null> {
    const settings = await this.whatsapp.getSettings();
    if (!settings.phoneNumberId || !settings.businessAccountId) return null;
    return { phoneNumberId: settings.phoneNumberId, businessAccountId: settings.businessAccountId, enabled: settings.enabled };
  }

  async acceptWebhook(payload: unknown) {
    const sender = await this.sender();
    if (!sender?.enabled) return;
    let changed = false;
    try {
      for (const incoming of parseWhatsAppWebhook(payload, sender.businessAccountId, sender.phoneNumberId)) {
        if (await this.saveIncoming(sender, incoming)) changed = true;
      }
    } finally {
      if (changed) this.gateway.emitWhatsAppInboxChanged(true);
    }
  }

  private async saveIncoming(sender: Sender, incoming: IncomingWhatsAppMessage) {
    const key = {
      businessAccountId: sender.businessAccountId, phoneNumberId: sender.phoneNumberId, customerWaId: incoming.customerWaId,
    };
    return this.prisma.$transaction(async tx => {
      await tx.whatsAppConversation.createMany({
        data: { ...key, customerName: incoming.customerName, lastInboundAt: incoming.occurredAt, lastActivityAt: incoming.occurredAt },
        skipDuplicates: true,
      });
      const conversation = await tx.whatsAppConversation.findUniqueOrThrow({
        where: { businessAccountId_phoneNumberId_customerWaId: key }, select: { id: true },
      });
      const saved = await tx.whatsAppInboxMessage.createMany({
        data: {
          conversationId: conversation.id, providerId: incoming.providerId, direction: WhatsAppMessageDirection.INBOUND,
          kind: incoming.kind, body: incoming.body, occurredAt: incoming.occurredAt, state: 'RECEIVED',
        },
        skipDuplicates: true,
      });
      if (!saved.count) return false;
      await tx.whatsAppConversation.updateMany({
        where: { id: conversation.id, lastInboundAt: { lte: incoming.occurredAt } },
        data: { lastInboundAt: incoming.occurredAt, customerName: incoming.customerName ?? undefined },
      });
      await tx.whatsAppConversation.updateMany({
        where: { id: conversation.id, lastActivityAt: { lt: incoming.occurredAt } },
        data: { lastActivityAt: incoming.occurredAt },
      });
      return true;
    });
  }

  async list(search?: string) {
    const sender = await this.sender();
    if (!sender) return { configured: false, enabled: false, conversations: [] };
    const query = search?.trim();
    const digits = query?.replace(/[^\d]/g, '');
    const filter: Prisma.WhatsAppConversationWhereInput = query
      ? { OR: [
        { customerName: { contains: query, mode: 'insensitive' } },
        { customerWaId: { contains: digits || query } },
      ] } : {};
    const rows = await this.prisma.whatsAppConversation.findMany({
      where: { phoneNumberId: sender.phoneNumberId, businessAccountId: sender.businessAccountId, ...filter },
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      take: batchSize,
      select: {
        id: true, customerWaId: true, customerName: true, lastActivityAt: true,
        messages: { orderBy: latestFirst, take: 1, select: messageSelect },
      },
    });
    return {
      configured: true, enabled: sender.enabled,
      conversations: rows.map(({ messages, ...conversation }) => ({ ...conversation, lastMessage: messages[0] ?? null })),
    };
  }

  private async findThread(id: string) {
    const sender = await this.sender();
    if (!sender) throw new NotFoundException('WhatsApp conversation not found.');
    const thread = await this.prisma.whatsAppConversation.findFirst({
      where: { id, phoneNumberId: sender.phoneNumberId, businessAccountId: sender.businessAccountId },
      select: { id: true, customerName: true, customerWaId: true, lastInboundAt: true },
    });
    if (!thread) throw new NotFoundException('WhatsApp conversation not found.');
    return { sender, thread };
  }

  async thread(id: string, before?: string) {
    const { sender, thread } = await this.findThread(id);
    const cursor = before && await this.prisma.whatsAppInboxMessage.findFirst({
      where: { id: before, conversationId: id }, select: { id: true },
    });
    if (before && !cursor) throw new BadRequestException('Older messages could not be found.');
    const messages = await this.prisma.whatsAppInboxMessage.findMany({
      where: { conversationId: id },
      orderBy: latestFirst, take: batchSize + 1, select: messageSelect,
      ...(cursor ? { skip: 1, cursor } : {}),
    });
    const page = messages.slice(0, batchSize);
    return {
      ...thread,
      enabled: sender.enabled,
      replyUntil: replyExpiresAt(thread.lastInboundAt),
      older: messages.length > batchSize ? page[page.length - 1].id : null,
      messages: page.reverse(),
    };
  }

  async reply(id: string, body: string, clientId: string, staffId: string) {
    const { sender, thread } = await this.findThread(id);
    const previous = await this.prisma.whatsAppInboxMessage.findFirst({
      where: { conversationId: id, clientId }, select: messageSelect,
    });
    if (previous) return previous;
    if (!sender.enabled) throw new BadRequestException('WhatsApp messaging is off.');
    if (replyExpiresAt(thread.lastInboundAt).getTime() <= Date.now()) {
      throw new ConflictException('The 24-hour reply window has closed. The customer can reopen it by sending a message.');
    }

    let queued;
    try {
      queued = await this.prisma.whatsAppInboxMessage.create({
        data: { conversationId: id, direction: WhatsAppMessageDirection.OUTBOUND, clientId, staffId, kind: 'text', body, state: 'SENDING' },
        select: messageSelect,
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const duplicate = await this.prisma.whatsAppInboxMessage.findFirst({
        where: { conversationId: id, clientId }, select: messageSelect,
      });
      if (!duplicate) throw new ConflictException('This reply was already submitted.');
      return duplicate;
    }

    let result: { providerId: string | undefined };
    try {
      result = await this.whatsapp.sendWhatsAppMessage({
        to: '+' + thread.customerWaId, type: 'text', text: body, phoneNumberId: sender.phoneNumberId,
      });
    } catch (error) {
      const state = error instanceof BadRequestException && !(error instanceof WhatsAppSendException && error.uncertain)
        ? 'FAILED' : 'UNKNOWN';
      return this.finishReply(id, queued.id, queued.occurredAt, state);
    }
    return this.finishReply(id, queued.id, queued.occurredAt, 'ACCEPTED', result.providerId);
  }

  private async finishReply(conversationId: string, id: string, occurredAt: Date, state: string, providerId?: string) {
    const updated = await this.prisma.$transaction(async tx => {
      const updated = await tx.whatsAppInboxMessage.update({ where: { id }, data: { state, providerId }, select: messageSelect });
      await tx.whatsAppConversation.updateMany({
        where: { id: conversationId, lastActivityAt: { lt: occurredAt } }, data: { lastActivityAt: occurredAt },
      });
      return updated;
    });
    this.gateway.emitWhatsAppInboxChanged();
    return updated;
  }
}
