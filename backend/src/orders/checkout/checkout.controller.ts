import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, Get, Headers, Injectable, NotFoundException, Param, Patch, Post, Query,
  Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import sharp from 'sharp';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { AssignProofDto, CheckoutConfigDto, CheckoutDto, CheckoutMethodDto, CheckoutPayDto, CheckoutQuoteDto, RejectProofDto } from './checkout.dto';
import { assertTracking, maxProofBytes, validateProof } from './checkout-policy';
import { CheckoutService } from './checkout.service';

function sendFile(res: Response, content: Uint8Array, mime: string, disposition: string) {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox', 'Content-Disposition': disposition });
  res.type(mime).send(Buffer.from(content));
}

@Injectable()
export class CheckoutStaffGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    return context.switchToHttp().getRequest().user?.isDemo !== true;
  }
}

@Controller('checkout')
export class CheckoutController {
  constructor(private checkout: CheckoutService, private db: PrismaService) {}

  @Get('config')
  config(@Query('table') table?: string) { return this.checkout.publicConfig(table); }

  @Get('asset/:id')
  async asset(@Param('id') id: string, @Query('download') download: string, @Res() res: Response) {
    const asset = await this.db.checkoutQrisAsset.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException('Image not found');
    sendFile(res, asset.png, 'image/png', download ? 'attachment; filename="Octopus-Cafe-QRIS.png"' : 'inline');
  }

  @Post('quote')
  quote(@Body() body: CheckoutQuoteDto) { return this.checkout.quote(body); }

  @Post('orders')
  @Throttle({ default: { limit: 45, ttl: 60_000, getTracker: req => String(req.ip) } })
  submit(@Body() body: CheckoutDto) { return this.checkout.submit(body); }

  @Get('orders/:id')
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  async track(@Param('id') id: string, @Headers('authorization') token: string, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    return this.checkout.track(id, token);
  }

  @Post('orders/:id/proofs')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('proof', { limits: { fileSize: maxProofBytes, files: 1, fields: 0 } }))
  async proof(@Param('id') id: string, @Headers('authorization') token: string, @UploadedFile() file?: Express.Multer.File) {
    assertTracking(id, token);
    if (!file) throw new BadRequestException('PROOF_REQUIRED');
    return this.checkout.addProof(id, { ...await validateProof(file.buffer, file.mimetype), source: 'WEB' });
  }
}

@Controller('checkout/cashier')
@UseGuards(JwtAuthGuard, RolesGuard, CheckoutStaffGuard)
@Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF)
export class CheckoutCashierController {
  constructor(private checkout: CheckoutService, private db: PrismaService) {}

  @Get('orders')
  @SkipThrottle()
  async list(@Query('search') search: string, @Query('method') method: string, @Query('before') before: string, @Query('tab') tab: string,
    @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    if (before && !Number.isFinite(Date.parse(before))) throw new BadRequestException('Invalid date');
    return this.checkout.list(search, method, before, tab);
  }

  @Get('orders/:id/audit')
  async audit(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    return this.db.checkoutEvent.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' } });
  }

  @Post('orders/:id/view')
  async view(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    const order = await this.db.order.findFirst({ where: { id, checkoutKey: { not: null } }, select: { id: true } });
    if (!order) throw new NotFoundException('QR order not found');
    await this.db.checkoutEvent.create({ data: { orderId: id, action: 'ORDER_VIEWED', actorId: user.id } });
    return { id };
  }

  @Patch('orders/:id/pay')
  pay(@Param('id') id: string, @Body() body: CheckoutPayDto, @CurrentUser() user: { id: string }) {
    return this.checkout.confirm(id, user, body);
  }

  @Patch('orders/:id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: { id: string }) { return this.checkout.close(id, user.id); }

  @Patch('orders/:id/method')
  method(@Param('id') id: string, @Body() body: CheckoutMethodDto, @CurrentUser() user: { id: string }) {
    return this.checkout.changeMethod(id, body.paymentMethod, user.id);
  }

  @Patch('orders/:id/reject')
  reject(@Param('id') id: string, @Body() body: RejectProofDto, @CurrentUser() user: { id: string }) {
    return this.checkout.reject(id, body.reason, user.id);
  }

  @Patch('proofs/:id/assign')
  assign(@Param('id') id: string, @Body() body: AssignProofDto, @CurrentUser() user: { id: string }) {
    return this.checkout.assignProof(id, body.orderId, user.id);
  }

  @Get('proofs/:id')
  async proof(@Param('id') id: string, @CurrentUser() user: { id: string }, @Res() res: Response) {
    const proof = await this.db.checkoutProof.findUnique({ where: { id }, select: { content: true, mime: true, orderId: true } });
    if (!proof) throw new NotFoundException('Payment evidence not found');
    if (proof.orderId) {
      await this.db.checkoutEvent.create({ data: { orderId: proof.orderId, action: 'PROOF_VIEWED', actorId: user.id, detail: { proofId: id } } });
    }
    sendFile(res, proof.content, proof.mime, proof.mime === 'application/pdf'
      ? 'attachment; filename="payment-proof.pdf"' : 'inline');
  }
}

@Controller('checkout/admin')
@UseGuards(JwtAuthGuard, RolesGuard, CheckoutStaffGuard)
@Roles(UserRole.ADMIN)
export class CheckoutAdminController {
  constructor(private checkout: CheckoutService) {}

  @Get('settings')
  config() { return this.checkout.config(); }

  @Patch('settings')
  update(@Body() body: CheckoutConfigDto) { return this.checkout.updateConfig(body); }

  @Post('assets/:kind')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: maxProofBytes, files: 1, fields: 0 } }))
  async asset(@Param('kind') kind: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file?.mimetype.startsWith('image/') || kind !== 'qris') throw new BadRequestException('Image required');
    await validateProof(file.buffer, file.mimetype);
    const image = sharp(file.buffer, { limitInputPixels: 16_000_000 }).rotate();
    const png = await image.png().toBuffer();
    return this.checkout.uploadAsset(png, 'qrisAssetId');
  }
}
