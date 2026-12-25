// Only tracing may be imported statically: anything that loads pg first would never be instrumented.
import { startTracing } from './tracing.js';

const stopTracing = await startTracing('ezcart-worker');
const [{ createContainer }, { serveMetrics }, { onShutdown }, { MessageBus, logger, pruneOperationalData }] = await Promise.all([
  import('./container.js'),
  import('./app.js'),
  import('./shutdown.js'),
  import('@ezcart/shared'),
]);

const c = createContainer('worker');
const bus = new MessageBus(
  c.config.RABBITMQ_URL,
  c.db,
  [c.delivery.orderConsumer, c.orders.deliveryConsumer, c.discovery.catalogueConsumer],
  c.config.MESSAGING_NAMESPACE,
);
await bus.start();

const every = (ms: number, name: string, job: () => Promise<unknown>) => {
  let running = false;
  return setInterval(() => {
    if (running) return;
    running = true;
    job()
      .catch((err: Error) => logger.warn({ job: name, err: err.message }, 'scheduled job failed'))
      .finally(() => (running = false));
  }, ms);
};
const timers = [
  every(3_000, 'assign-deliveries', () => c.delivery.assignPending()), // partners who became free since
  every(3_600_000, 'prune', async () => {
    await pruneOperationalData(c.db);
    await c.identity.pruneSessions();
  }),
];
const metricsServer = serveMetrics(c.config.METRICS_PORT + (process.env['NODE_ENV'] === 'production' ? 0 : 1));
logger.info('worker started');

onShutdown(async () => {
  timers.forEach(clearInterval);
  metricsServer.close();
  await bus.stop();
  c.redis.disconnect();
  await c.db.close();
  await stopTracing();
});
