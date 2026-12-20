import { CheckoutService } from './checkout/checkout.service';
import { CheckoutController, CheckoutCashierController, CheckoutAdminController } from './checkout/checkout.controller';
import { Module } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { OrdersGateway } from './orders.gateway';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';

import { KitchenStationsController } from '../kitchen/kitchen-stations.controller';
import { StationService } from '../kitchen/station.service';
import { KitchenPrintController } from '../kitchen/kitchen-print.controller';
import { KitchenPrintService } from '../kitchen/kitchen-print.service';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [CheckoutController, CheckoutCashierController, CheckoutAdminController, OrdersController, KitchenStationsController, KitchenPrintController],
  providers: [CheckoutService, OrdersService, OrdersGateway, StationService, KitchenPrintService],
  exports: [CheckoutService, OrdersService, OrdersGateway],
})
export class OrdersModule {}
