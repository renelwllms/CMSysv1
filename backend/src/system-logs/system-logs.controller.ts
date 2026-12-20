import { Body, Controller, Get, Header, Patch, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { defaultRetentionDays, SystemLogsService } from './system-logs.service';

class LogQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days = defaultRetentionDays;

  @IsOptional()
  @IsIn(['all', 'info', 'warn', 'error'])
  level = 'all';
}

class RetentionDto {
  @IsInt()
  @Min(1)
  @Max(90)
  days: number;
}

@Controller('admin/system-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class SystemLogsController {
  constructor(private readonly logs: SystemLogsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Query() query: LogQuery) {
    const [logs, attention] = await Promise.all([this.logs.read(query.days, query.level, 100), this.logs.attention()]);
    return { ...logs, attention };
  }

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="brewpoint-system-logs.json"')
  download(@Query() query: LogQuery) {
    return this.logs.read(query.days, query.level, 5000);
  }

  @Patch('retention')
  @Header('Cache-Control', 'no-store')
  updateRetention(@Body() body: RetentionDto) {
    return this.logs.saveRetention(body.days);
  }
}
