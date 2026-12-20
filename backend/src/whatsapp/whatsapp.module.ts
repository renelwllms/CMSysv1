import { WhatsappCheckoutService } from './whatsapp-checkout.service';
import { Module } from '@nestjs/common';
import { WhatsappService } from './whatsapp.service';
import { WhatsappInboxService } from './whatsapp-inbox.service';
import { WhatsappInboxController } from './whatsapp-inbox.controller';
import { WhatsappController } from './whatsapp.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { OrdersModule } from '../orders/orders.module';

import { SystemLogsModule } from '../system-logs/system-logs.module';

@Module({
  imports: [PrismaModule, SystemLogsModule, OrdersModule],
  providers: [WhatsappCheckoutService, WhatsappService, WhatsappInboxService],
  controllers: [WhatsappController, WhatsappInboxController],
  exports: [WhatsappService],
})
export class WhatsappModule {}
