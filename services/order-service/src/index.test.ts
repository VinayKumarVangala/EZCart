import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canTransition, type OrderStatus } from './index.js';

test('orders move only forward, and cancel only before acceptance', () => {
  const all: OrderStatus[] = ['placed', 'accepted', 'picked_up', 'delivered', 'cancelled'];
  const legal = all.flatMap((a) => all.filter((b) => canTransition(a, b)).map((b) => `${a}>${b}`));
  assert.deepEqual(legal, ['placed>accepted', 'placed>cancelled', 'accepted>picked_up', 'picked_up>delivered']);
});
