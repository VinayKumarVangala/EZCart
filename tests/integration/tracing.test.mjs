import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { HYD, eventually, startStack } from './harness.mjs';

const spans = [];
let s, collector;
before(async () => {
  // Stands in for Jaeger: accepts OTLP over HTTP in its JSON form.
  collector = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    for (const r of JSON.parse(body).resourceSpans) {
      const service = r.resource.attributes.find((a) => a.key === 'service.name').value.stringValue;
      for (const scope of r.scopeSpans) for (const span of scope.spans) spans.push({ service, ...span });
    }
    res.setHeader('content-type', 'application/json').end('{}');
  }).listen(0, '127.0.0.1');
  await new Promise((r) => collector.once('listening', r));
  s = await startStack('tracing', {
    redisDb: 6,
    env: { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/traces`, OTEL_BSP_SCHEDULE_DELAY: '200' },
  });
});
after(async () => {
  await s?.stop();
  collector.close();
});

test('one trace covers the request, its queries and the work it causes in the worker', async () => {
  const admin = await s.signUp('admin');
  const { store, offers } = await s.openStore(admin, [{ name: 'Traced Lamp', brand: 'Acme', category: 'Groceries', pricePaise: 5000, stock: 3 }]);
  const customer = await s.signUp('customer');
  const order = { merchantId: store.id, items: [{ offerId: offers[0].id, quantity: 1 }], address: '12 Test Road', ...HYD, expectedTotalPaise: 5000 };
  assert.equal((await customer.post('/v1/orders', order, s.key())).status, 201);

  const consumed = await eventually(() => spans.find((x) => x.service === 'ezcart-worker' && x.name.includes('order.placed.v1')), 'the consumer span');
  const trace = await eventually(() => {
    const t = spans.filter((x) => x.traceId === consumed.traceId);
    return t.some((x) => x.service === 'ezcart-api' && !x.parentSpanId) && t;
  }, 'the request span');
  assert.ok(
    trace.some((x) => x.service === 'ezcart-api' && x.name.startsWith('pg')),
    'database spans in the API',
  );
  assert.ok(
    trace.some((x) => x.service === 'ezcart-worker' && x.name.startsWith('pg')),
    'database spans in the worker',
  );
  // Statements are recorded; parameter values, which can be personal, must not be.
  assert.ok(!JSON.stringify(trace).includes('12 Test Road'));
});
