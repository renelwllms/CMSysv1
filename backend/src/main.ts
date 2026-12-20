import { NestFactory } from '@nestjs/core';
import { ConsoleLogger, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { SystemLogsService } from './system-logs/system-logs.service';
import cookieParser from 'cookie-parser';

const logContexts = new Set([
  'ExceptionsHandler', 'TasksService', 'ContactController', 'WhatsappService', 'OrdersGateway',
  'KitchenPrintService', 'BackupService', 'SystemLogsService', 'Scheduler',
]);

class SystemConsoleLogger extends ConsoleLogger {
  constructor(private readonly logs: SystemLogsService) {
    super();
  }

  override warn(message: unknown, ...optional: unknown[]) {
    super.warn(message, ...optional);
    this.recordDiagnostic('warn', optional);
  }

  override error(message: unknown, ...optional: unknown[]) {
    super.error(message, ...optional);
    this.recordDiagnostic('error', optional);
  }

  private recordDiagnostic(level: 'warn' | 'error', optional: unknown[]) {
    const context = optional.at(-1);
    this.logs.record({ source: 'backend', level, event: 'service',
      area: typeof context === 'string' && logContexts.has(context) ? context : 'Backend' });
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  const logs = app.get(SystemLogsService);
  app.useLogger(new SystemConsoleLogger(logs));
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    const start = Date.now();
    res.setHeader('X-Request-Id', requestId);
    res.once('finish', () => {
      const status = res.statusCode;
      const route = typeof req.route?.path === 'string' ? req.route.path : undefined;
      if (req.method === 'OPTIONS' || route?.startsWith('/api/admin/system-logs') || route === '/') return;
      logs.record({
        source: 'backend', event: 'http', level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        area: route, method: req.method, status, durationMs: Date.now() - start, requestId,
      });
    });
    next();
  });

  const proxies = process.env.TRUSTED_PROXY_CIDRS?.split(',').map(value => value.trim()).filter(Boolean);
  if (proxies?.length) app.set('trust proxy', proxies);

  // Enable CORS
  const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'https://cms.edgepoint.co.nz',
    process.env.FRONTEND_URL,
  ].filter(Boolean);

  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, Postman)
      if (!origin) return callback(null, true);

      const baseDomain = process.env.TENANT_BASE_DOMAIN;
      const isTenantSubdomain = baseDomain && origin.startsWith('https://') && origin.endsWith('.' + baseDomain.replace(/^\./, ''));

      if (allowedOrigins.includes(origin) || isTenantSubdomain) {
        callback(null, true);
      } else {
        callback(new ForbiddenException('Origin is not allowed'));
      }
    },
    credentials: true,
    exposedHeaders: ['X-Request-Id'],
  });

  app.use(['/api/auth', '/api/contact', '/api/kitchen-stations', '/api/kitchen-print'], (
    _request: Request, response: Response, next: NextFunction,
  ) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Serve static files
  app.useStaticAssets(join(__dirname, '..', '..', 'uploads'), {
    prefix: '/uploads',
  });

  // Cookies
  app.use(cookieParser());

  // Enable validation pipes globally
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Set global prefix
  app.setGlobalPrefix('api');

  const port = process.env.PORT || 4000;
  await app.listen(port);

  console.log(`\n🚀 Server is running on: http://localhost:${port}`);
  console.log(`📡 API available at: http://localhost:${port}/api`);
  console.log(`📁 Uploads available at: http://localhost:${port}/uploads\n`);
}
bootstrap();
