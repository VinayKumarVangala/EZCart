import 'reflect-metadata';
import { createServer } from 'node:http';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { logger, registry } from '@ezcart/shared';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { CONTAINER, createContainer, type Container } from './container.js';
import {
  AdminController,
  AuthController,
  DeliveryController,
  DevController,
  DiscoveryController,
  HealthController,
  MerchantController,
  OrderController,
} from './controllers.js';
import { AccessGuard, ErrorFilter, requestMiddleware } from './http.js';

export async function createApp(container: Container): Promise<NestExpressApplication> {
  @Module({
    controllers: [
      AuthController,
      DiscoveryController,
      OrderController,
      MerchantController,
      DeliveryController,
      AdminController,
      DevController,
      HealthController,
    ],
    providers: [
      { provide: CONTAINER, useValue: container },
      { provide: APP_GUARD, useClass: AccessGuard },
      { provide: APP_FILTER, useClass: ErrorFilter },
    ],
  })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'], bodyParser: false });
  // Count proxies instead of trusting address ranges: each hop appends the peer it saw, so with one
  // proxy only the last X-Forwarded-For entry is believed and a forged one is ignored.
  app.set('trust proxy', container.config.TRUSTED_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(requestMiddleware);
  app.use(helmet());
  app.use(compression()); // negotiates Brotli or gzip
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '256kb' });
  return app;
}

/** Metrics live on their own port, which is never published outside the container network. */
export function serveMetrics(port: number, host = '0.0.0.0') {
  const server = createServer((req, res) => {
    if (req.url !== '/metrics') return void res.writeHead(404).end();
    void registry.metrics().then((body) => res.writeHead(200, { 'content-type': registry.contentType }).end(body));
  });
  server.on('error', (err) => logger.warn({ err: err.message }, 'metrics endpoint unavailable'));
  server.listen(port, host);
  return server;
}

export async function runApi(): Promise<() => Promise<void>> {
  const container = createContainer('api');
  await container.catalogue.rebuildScreen();
  const app = await createApp(container);
  const server = await app.listen(container.config.API_PORT, '0.0.0.0');
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  const metricsServer = serveMetrics(container.config.METRICS_PORT);
  const daily = setInterval(
    () => void container.catalogue.rebuildScreen().catch((err: Error) => logger.warn({ err: err.message }, 'duplicate screen rebuild failed')),
    86_400_000,
  );
  logger.info({ port: container.config.API_PORT }, 'api listening');
  return async () => {
    clearInterval(daily);
    metricsServer.close();
    await app.close();
    container.redis.disconnect();
    await container.db.close();
  };
}
