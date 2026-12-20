import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  ForbiddenException,
  ServiceUnavailableException,
  Req,
  Post,
  Query,
  Res,
  Param,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { RawBodyRequest } from '@nestjs/common';
import { validWhatsAppSignature } from './whatsapp-webhook-signature';
import { CheckoutStaffGuard } from '../orders/checkout/checkout.controller';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { WhatsappCheckoutService } from './whatsapp-checkout.service';
import { WhatsappInboxService } from './whatsapp-inbox.service';
import { WhatsappService } from './whatsapp.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '@prisma/client';
import { UpdateWhatsappSettingsDto } from './dto/update-whatsapp-settings.dto';
import { SendTestMessageDto } from './dto/send-test-message.dto';

@Controller()
export class WhatsappController {
  constructor(private readonly whatsappService: WhatsappService, private readonly inbox: WhatsappInboxService,
    private readonly checkout: WhatsappCheckoutService) {}

  @Get('admin/whatsapp-settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async getSettings() {
    const settings = await this.whatsappService.getSettings();
    return this.whatsappService.sanitizeSettings(settings);
  }

  @Get('admin/whatsapp-settings/diagnostics')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  diagnostics() {
    return this.whatsappService.getDiagnostics();
  }

  @Post('admin/whatsapp-settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async updateSettings(@Body() body: UpdateWhatsappSettingsDto) {
    return this.whatsappService.updateSettings(body);
  }

  @Post('admin/whatsapp-settings/test')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async sendTestMessage(@Body() body: SendTestMessageDto) {
    return this.whatsappService.sendTestMessage(body);
  }

  @Get('admin/whatsapp-settings/subscription')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  subscription() { return this.checkout.subscription(); }

  @Post('checkout/cashier/orders/:id/resend')
  @UseGuards(JwtAuthGuard, RolesGuard, CheckoutStaffGuard)
  @Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF)
  resend(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.checkout.resend(id, user.id);
  }

  @Get('webhooks/whatsapp')
  async verifyWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    const settings = await this.whatsappService.getSettings();
    if (mode === 'subscribe' && token && token === settings.webhookVerifyToken) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Forbidden');
  }

  @Post('webhooks/whatsapp')
  @HttpCode(200)
  async handleWebhook(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    const secret = this.whatsappService.webhookAppSecret();
    if (!secret) throw new ServiceUnavailableException('WhatsApp webhook verification is not configured.');
    if (!validWhatsAppSignature(secret, req.rawBody, signature)) {
      throw new ForbiddenException('Invalid WhatsApp webhook signature.');
    }
    await this.inbox.acceptWebhook(req.body);
    await this.checkout.acceptWebhook(req.body);
    await this.whatsappService.logInboundWebhook();
    return { received: true };
  }
}
