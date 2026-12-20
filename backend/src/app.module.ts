import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { MenuModule } from './menu/menu.module';
import { TablesModule } from './tables/tables.module';
import { OrdersModule } from './orders/orders.module';
import { TasksModule } from './tasks/tasks.module';
import { SettingsModule } from './settings/settings.module';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { DemoReadonlyInterceptor } from './auth/interceptors/demo-readonly.interceptor';
import { BackupModule } from './backup/backup.module';
import { ContactController, ContactRateGuard } from './contact/contact.controller';
import { SystemLogsModule } from './system-logs/system-logs.module';
import { StaffModule } from './staff/staff.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    ThrottlerModule.forRoot([{
      ttl: 60_000,
      limit: 240,
    }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    MenuModule,
    TablesModule,
    OrdersModule,
    TasksModule,
    SettingsModule,
    WhatsappModule,
    BackupModule,
    StaffModule,
    SystemLogsModule,
  ],
  controllers: [AppController, ContactController],
  providers: [
    AppService,
    ContactRateGuard,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: DemoReadonlyInterceptor,
    },
  ],
})
export class AppModule {}
