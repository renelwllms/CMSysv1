import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { WhatsappInboxService } from './whatsapp-inbox.service';

class InboxQuery {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

class ThreadQuery {
  @IsOptional()
  @IsUUID('4')
  before?: string;
}

class ReplyDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(1, 4096)
  text: string;

  @IsUUID('4')
  clientId: string;
}

@Controller('whatsapp/inbox')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF)
export class WhatsappInboxController {
  constructor(private readonly inbox: WhatsappInboxService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: InboxQuery) {
    return this.inbox.list(query.search);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  thread(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Query() query: ThreadQuery) {
    return this.inbox.thread(id, query.before);
  }

  @Post(':id/replies')
  @Header('Cache-Control', 'no-store')
  reply(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() body: ReplyDto, @CurrentUser() user: { id: string }) {
    return this.inbox.reply(id, body.text, body.clientId, user.id);
  }
}
