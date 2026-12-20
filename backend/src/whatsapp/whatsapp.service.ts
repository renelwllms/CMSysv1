import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { WhatsAppSendException } from './whatsapp-send.exception';
import { SystemLogsService } from '../system-logs/system-logs.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateWhatsappSettingsDto } from './dto/update-whatsapp-settings.dto';
import { SendTestMessageDto } from './dto/send-test-message.dto';
import { SendWhatsAppMessageParams } from './interfaces/send-whatsapp-message.interface';
import { WhatsAppMessageDirection, Prisma } from '@prisma/client';
import { whatsappDiagnostic, type WhatsAppLocalFailure } from './whatsapp-diagnostics';

@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);
  private readonly apiVersion = process.env.WHATSAPP_API_VERSION || 'v25.0';

  constructor(private readonly prisma: PrismaService, private readonly systemLogs: SystemLogsService) {}

  webhookAppSecret() {
    return process.env.WHATSAPP_APP_SECRET?.trim() || undefined;
  }

  async getSettings() {
    let settings = await this.prisma.whatsAppSettings.findFirst({
    });

    if (!settings) {
      settings = await this.prisma.whatsAppSettings.create({
        data: {},
      });
    }

    return settings;
  }

  async getDiagnostics() {
    const logCutoff = new Date(Date.now() - await this.systemLogs.retentionDays() * 86_400_000);
    const recent = (where: Prisma.WhatsAppLogWhereInput) => this.prisma.whatsAppLog.findMany({
      where: { ...where, createdAt: { gte: logCutoff } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
      select: { id: true, createdAt: true, direction: true, statusCode: true, errorMessage: true },
    });
    const outbound = { direction: WhatsAppMessageDirection.OUTBOUND };
    const [settings, failures, accepted, inbound] = await Promise.all([
      this.prisma.whatsAppSettings.findFirst({
        select: {
          enabled: true, phoneNumberId: true, businessAccountId: true, accessToken: true,
          webhookVerifyToken: true, defaultCountryCode: true, lastUpdatedAt: true,
        },
      }),
      recent({ ...outbound, OR: [
        { errorMessage: { not: null } }, { statusCode: null }, { statusCode: { lt: 200 } }, { statusCode: { gte: 300 } },
      ] }),
      recent({ ...outbound, errorMessage: null, statusCode: { gte: 200, lt: 300 } }),
      recent({ direction: WhatsAppMessageDirection.INBOUND }),
    ]);

    return {
      enabled: settings?.enabled ?? false,
      apiVersion: this.apiVersion,
      apiVersionSource: process.env.WHATSAPP_API_VERSION ? 'environment' : 'default',
      updatedAt: settings?.lastUpdatedAt ?? null,
      configuration: {
        phoneNumber: Boolean(settings?.phoneNumberId),
        businessAccount: Boolean(settings?.businessAccountId),
        accessToken: Boolean(settings?.accessToken),
        webhookToken: Boolean(settings?.webhookVerifyToken),
        webhookSignature: Boolean(this.webhookAppSecret()),
        countryCode: Boolean(settings?.defaultCountryCode),
      },
      events: [...failures, ...accepted, ...inbound]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(whatsappDiagnostic),
    };
  }

  sanitizeSettings(settings: Awaited<ReturnType<typeof this.getSettings>>) {
    if (!settings) return null;
    const { accessToken, ...rest } = settings;
    return {
      ...rest,
      accessTokenMasked: accessToken ? this.maskToken(accessToken) : null,
      hasAccessToken: Boolean(accessToken),
    };
  }

  async updateSettings(dto: UpdateWhatsappSettingsDto) {
    const existing = await this.getSettings();
    const nextEnabled = dto.enabled ?? existing.enabled;

    if (nextEnabled) {
      const missing: string[] = [];
      if (!dto.phoneNumberId && !existing.phoneNumberId) missing.push('phoneNumberId');
      if (!dto.businessAccountId && !existing.businessAccountId) missing.push('businessAccountId');
      if (!dto.webhookVerifyToken && !existing.webhookVerifyToken) missing.push('webhookVerifyToken');
      if (!dto.accessToken && !existing.accessToken) missing.push('accessToken');

      if (missing.length) {
        throw new BadRequestException(
          `Missing required fields for enabling WhatsApp: ${missing.join(', ')}`,
        );
      }
    }

    const data = {
      enabled: dto.enabled ?? existing.enabled,
      phoneNumberId: dto.phoneNumberId ?? existing.phoneNumberId,
      businessAccountId: dto.businessAccountId ?? existing.businessAccountId,
      webhookVerifyToken: dto.webhookVerifyToken ?? existing.webhookVerifyToken,
      defaultCountryCode: dto.defaultCountryCode ?? existing.defaultCountryCode,
      lastUpdatedAt: new Date(),
    } as any;

    if (dto.accessToken) {
      data.accessToken = dto.accessToken;
    }

    const wasEnabled = existing.enabled;

    const updated = await this.prisma.whatsAppSettings.update({
      where: { id: existing.id },
      data,
    });

    if (!wasEnabled && updated.enabled) {
      this.logger.log('WhatsApp integration enabled');
    }

    return this.sanitizeSettings(updated);
  }

  async sendTestMessage(dto: SendTestMessageDto) {
    const message = dto.message || 'Test message from Della Café WhatsApp integration.';
    await this.sendWhatsAppMessage({
      to: dto.testPhone,
      type: 'text',
      text: message,
    });
    return { success: true };
  }

  async sendWhatsAppMessage(params: SendWhatsAppMessageParams) {
    const settings = await this.getSettings();

    const blocked = async (localCode: WhatsAppLocalFailure, message: string): Promise<never> => {
      await this.recordOutbound(settings.id, params.type, { errorMessage: JSON.stringify({ localCode }) });
      throw new BadRequestException(message);
    };
    if (!settings.enabled) return blocked('DISABLED', 'WhatsApp messaging is disabled.');
    if (!settings.phoneNumberId || !settings.accessToken) {
      return blocked('MISSING_CONFIGURATION', 'WhatsApp configuration is incomplete.');
    }
    if (params.phoneNumberId && params.phoneNumberId !== settings.phoneNumberId) {
      throw new WhatsAppSendException('The WhatsApp sender changed. Reopen the inbox before replying.');
    }

    const recipient = this.normalizePhoneNumber(params.to, settings.defaultCountryCode || undefined);
    if (!recipient) return blocked('INVALID_RECIPIENT', 'Invalid recipient phone number.');

    const url = `https://graph.facebook.com/${this.apiVersion}/${settings.phoneNumberId}/messages`;
    const headers = {
      Authorization: `Bearer ${settings.accessToken}`,
      'Content-Type': 'application/json',
    };

    let payload: ReturnType<typeof this.buildPayload>;
    try {
      payload = this.buildPayload(params, recipient);
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      return blocked('INVALID_MESSAGE', error.message);
    }

    let statusCode: number;
    let providerId: string | undefined;
    try {
      const response = await axios.post(url, payload, { headers, timeout: 15_000 });
      statusCode = response.status;
      const id = response.data?.messages?.[0]?.id;
      if (typeof id === 'string' && id.length <= 256) providerId = id;
    } catch (error) {
      const provider = axios.isAxiosError(error) ? error.response?.data?.error : undefined;
      const transportCode = axios.isAxiosError(error) && !error.response ? error.code : undefined;
      await this.recordOutbound(settings.id, params.type, {
        statusCode: axios.isAxiosError(error) ? error.response?.status : undefined,
        errorMessage: JSON.stringify({
          error: provider && { code: provider.code, error_subcode: provider.error_subcode, type: provider.type },
          transportCode,
        }),
      });
      const httpStatus = axios.isAxiosError(error) ? error.response?.status : undefined;
      throw new WhatsAppSendException('WhatsApp send failed. Check WhatsApp diagnostics for details.',
        httpStatus === undefined || httpStatus === 408 || httpStatus >= 500, httpStatus === 429);
    }

    await this.recordOutbound(settings.id, params.type, { statusCode });
    return { providerId };
  }

  private async recordOutbound(settingsId: string, type: SendWhatsAppMessageParams['type'], result: {
    statusCode?: number;
    errorMessage?: string;
  }) {
    try {
      await this.logMessage({
        settingsId, direction: WhatsAppMessageDirection.OUTBOUND, payload: { type }, ...result,
      });
    } catch {
      this.logger.warn('A WhatsApp outbound diagnostic could not be saved');
    }
  }

  async logInboundWebhook() {
    const settings = await this.getSettings();
    await this.logMessage({
      settingsId: settings.id,
      direction: WhatsAppMessageDirection.INBOUND,
      payload: { type: 'verified-webhook' },
    });
  }

  private buildPayload(params: SendWhatsAppMessageParams, to: string) {
    switch (params.type) {
      case 'text':
        if (!params.text) {
          throw new BadRequestException('Text message requires text content.');
        }
        return {
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { body: params.text },
        };
      case 'template':
        if (!params.templateName) {
          throw new BadRequestException('Template messages require templateName.');
        }
        return {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          ...(params.callbackData && { biz_opaque_callback_data: params.callbackData }),
          template: {
            name: params.templateName,
            language: { code: params.templateLanguageCode || 'en_US' },
            components: [
              ...(params.templateImageId ? [{ type: 'header', parameters: [
                { type: 'image', image: { id: params.templateImageId } },
              ] }] : []),
              ...(params.templateParams ? [{ type: 'body', parameters: Object.values(params.templateParams).map(value => ({
                type: 'text', text: value,
              })) }] : []),
            ],
          },
        };
      case 'media':
        if (!params.mediaUrl) {
          throw new BadRequestException('Media messages require mediaUrl.');
        }
        if (params.mediaType === 'document') {
          return {
            messaging_product: 'whatsapp',
            to,
            type: 'document',
            document: {
              link: params.mediaUrl,
              caption: params.caption,
            },
          };
        }
        return {
          messaging_product: 'whatsapp',
          to,
          type: 'image',
          image: {
            link: params.mediaUrl,
            caption: params.caption || params.text,
          },
        };
      default:
        throw new BadRequestException(`Unsupported message type: ${params.type}`);
    }
  }

  private normalizePhoneNumber(phone: string, defaultCountryCode?: string | null) {
    if (!phone) return null;
    let normalized = phone.replace(/[^\d+]/g, '');
    if (normalized.startsWith('00')) {
      normalized = `+${normalized.slice(2)}`;
    }
    if (!normalized.startsWith('+')) {
      if (!defaultCountryCode || !/^\+?[1-9]\d{0,2}$/.test(defaultCountryCode)) return null;
      const stripped = normalized.startsWith('0') ? normalized.slice(1) : normalized;
      normalized = `+${defaultCountryCode.replace(/^\+/, '')}${stripped}`;
    }
    return /^\+[1-9]\d{6,14}$/.test(normalized) ? normalized : null;
  }

  private maskToken(token: string) {
    if (!token) return null;
    if (token.length <= 6) {
      return `${'*'.repeat(token.length - 1)}${token.slice(-1)}`;
    }
    return `${token.slice(0, 3)}****${token.slice(-3)}`;
  }

  private async logMessage({
    settingsId,
    direction,
    payload,
    statusCode,
    errorMessage,
  }: {
    settingsId: string;
    direction: WhatsAppMessageDirection;
    payload: Prisma.InputJsonValue;
    statusCode?: number;
    errorMessage?: string;
  }) {
    await this.prisma.whatsAppLog.create({
      data: {
        direction,
        payload,
        statusCode,
        errorMessage,
        whatsAppSettingsId: settingsId,
      },
    });
  }
}
