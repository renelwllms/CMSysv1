import { Body, Controller, Get, Param, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { OrderStatus, UserRole } from '@prisma/client';
import { IsIn, IsString, Length, MaxLength } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { OrdersGateway } from '../orders/orders.gateway';
import { OrdersService } from '../orders/orders.service';
import { KITCHEN_COOKIE, STATION_MS, StationService } from './station.service';

class NameDto {
  @IsString()
  @Length(1, 80)
  name: string;
}

class PairDto {
  @IsString()
  @MaxLength(24)
  code: string;
}

class StatusDto {
  @IsIn([OrderStatus.COOKING, OrderStatus.READY, OrderStatus.COMPLETED])
  status: OrderStatus;
}

@Controller('kitchen-stations')
export class KitchenStationsController {
  constructor(
    private readonly stations: StationService,
    private readonly auth: AuthService,
    private readonly orders: OrdersService,
    private readonly gateway: OrdersGateway,
  ) {}

  @Get('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  list() {
    return this.stations.list();
  }

  @Post('admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async create(@Body() dto: NameDto, @CurrentUser() user: { id: string; sid: string }) {
    await this.auth.requireFresh(user.sid);
    return this.stations.create(dto.name, user.id);
  }

  @Post('admin/:id/revoke')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async revoke(@Param('id') id: string, @CurrentUser() user: { sid: string }) {
    await this.auth.requireFresh(user.sid);
    await this.stations.revoke(id);
    this.gateway.disconnectKitchenStation(id);
    return { revoked: true };
  }

  @Post('pair')
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  async pair(@Body() dto: PairDto, @Res({ passthrough: true }) res: Response) {
    const token = await this.stations.pair(dto.code);
    res.cookie(KITCHEN_COOKIE, token, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: STATION_MS,
    });
    return { paired: true };
  }

  @Get('session')
  session(@Req() req: Request) {
    return this.stations.authorize(req.cookies?.[KITCHEN_COOKIE]);
  }

  @Get('queue')
  async queue(@Req() req: Request) {
    await this.stations.authorize(req.cookies?.[KITCHEN_COOKIE]);
    return this.orders.getKitchenOrders();
  }

  @Get('stats')
  async stats(@Req() req: Request) {
    await this.stations.authorize(req.cookies?.[KITCHEN_COOKIE]);
    return this.orders.getKitchenStats();
  }

  @Patch('orders/:id')
  async move(@Param('id') id: string, @Body() dto: StatusDto, @Req() req: Request) {
    const station = await this.stations.authorize(req.cookies?.[KITCHEN_COOKIE]);
    await this.orders.updateStatus(id, dto, undefined, station.id);
    return { updated: true };
  }
}
