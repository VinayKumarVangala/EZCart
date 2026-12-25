import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SearchSmartAdapter } from './index.js';

const dataset = { seed: 1, uniqueTermCount: 10 };
const m = { latencyNanos: 1, retrievalNanos: 1, candidateCount: 1, termsScanned: 0, trieNodesVisited: 1, cacheHit: false, typoFallbackUsed: true };
const response = {
  normalizedQuery: 'samsng',
  suggestions: [
    {
      termId: 1,
      text: 'Samsung',
      productId: 27,
      category: 'Laptops',
      termType: 'BRAND',
      explanation: 'Auto-corrected → "samsung" (edit dist 1) • Prefix 1.00',
    },
  ],
  metrics: m,
};
function adapter(seed: number, respond: (url: string) => unknown = () => response) {
  const urls: string[] = [];
  const fake = (async (url: string) => {
    urls.push(url);
    const body = url.includes('summary') ? { seed, uniqueTermCount: 10, productCount: 1, ready: true } : respond(url);
    return new Response(JSON.stringify(body));
  }) as unknown as typeof fetch;
  return { urls, a: new SearchSmartAdapter({ baseUrl: 'http://s', secret: 'x'.repeat(16), dataset, fetch: fake }) };
}

test('extracts the corrected query and product hints', async () => {
  const { a } = adapter(1);
  const r = await a.search('samsng', null);
  assert.deepEqual([r!.query, r!.corrected, r!.productRefs], ['samsung', true, [27]]);
});

test('ignores product ids when the dataset does not match', async () => {
  assert.deepEqual((await adapter(2).a.search('x', null))!.productRefs, []);
});

test('never sends a raw user id and keeps guests anonymous', async () => {
  const { a, urls } = adapter(1);
  await a.search('x', 'user-123');
  await a.search('x', null);
  const calls = urls.filter((u) => u.includes('/search/smart'));
  assert.ok(!calls[0]!.includes('user-123'));
  assert.match(calls[1]!, /userId=anonymous/);
});

test('returns null on bad responses and opens the circuit', async () => {
  const { a, urls } = adapter(1, () => ({ unexpected: true }));
  for (let i = 0; i < 8; i++) assert.equal(await a.search('x', null), null);
  assert.equal(a.breaker.state, 'open');
  assert.equal(urls.filter((u) => u.includes('/search/smart')).length, 5);
});

test('without an address it is switched off and never calls out', async () => {
  let calls = 0;
  const off = new SearchSmartAdapter({ baseUrl: '', secret: 'x'.repeat(16), dataset, fetch: async () => (calls++, new Response()) });
  assert.equal(await off.search('sam', null), null);
  await off.recordSelection('user', 1);
  await assert.rejects(off.compare('sam'), /not configured/);
  assert.equal(calls, 0);
  assert.equal(off.breaker.state, 'closed');
});
