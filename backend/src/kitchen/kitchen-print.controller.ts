import { BadRequestException, Query, Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsString, Length, MaxLength } from 'class-validator';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { KitchenPrintService } from './kitchen-print.service';

function destination(value?: string) {
  if (value === undefined || value === 'KITCHEN') return 'KITCHEN';
  if (value === 'RECEPTION') return value;
  throw new BadRequestException('Unknown printer destination');
}

class PrintSettingDto {
  @IsBoolean()
  enabled: boolean;

  @IsBoolean()
  physicalTestConfirmed = false;
}

class ReprintDto {
  @IsString()
  @Length(1, 80)
  orderNumber: string;
}

class ResultDto {
  @IsString()
  @MaxLength(64)
  claimToken: string;

  @IsIn(['PRINTED', 'RETRY', 'REVIEW'])
  result: 'PRINTED' | 'RETRY' | 'REVIEW';
}

@Controller('kitchen-print')
export class KitchenPrintController {
  constructor(private readonly print: KitchenPrintService, private readonly auth: AuthService) {}

  @Get('settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  status(@Query('destination') target: string) {
    return this.print.status(destination(target));
  }

  @Post('settings/provision')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async provision(@Query('destination') target: string, @CurrentUser() user: { sid: string }) {
    await this.auth.requireFresh(user.sid);
    return this.print.provision(destination(target));
  }

  @Post('settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  setEnabled(@Query('destination') target: string, @Body() dto: PrintSettingDto) {
    return this.print.setEnabled(dto.enabled, dto.physicalTestConfirmed, destination(target));
  }

  @Post('settings/test')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  test(@Query('destination') target: string, @CurrentUser() user: { id: string }) {
    return this.print.test(user.id, destination(target));
  }

  @Post('settings/reprint')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  reprint(@Query('destination') target: string, @Body() dto: ReprintDto, @CurrentUser() user: { id: string }) {
    return this.print.reprint(dto.orderNumber, user.id, destination(target));
  }

  @Post('agent/claim')
  claim(@Headers('authorization') auth?: string) {
    return this.print.claim(auth);
  }

  @Post('agent/finish/:id')
  finish(@Param('id') id: string, @Body() dto: ResultDto, @Headers('authorization') auth?: string) {
    return this.print.result(id, dto.claimToken, dto.result, auth);
  }
}
