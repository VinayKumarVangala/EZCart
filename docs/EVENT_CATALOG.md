# Event catalogue

Payload schemas are in [packages/contracts](../packages/contracts/src/index.ts). The name ends in its version; a breaking change is a new name published beside the old one.

| Event | Published when | Consumer | Effect |
|---|---|---|---|
| `order.placed.v1` | an order commits | `delivery.orders` | create the delivery, look for a partner |
| `order.accepted.v1` | the store accepts | `delivery.orders` | allow pickup |
| `order.cancelled.v1` | customer or store cancels | `delivery.orders` | cancel, free the partner |
| `delivery.status_changed.v1` | assigned, picked up, delivered | `orders.delivery-status` | update the order and its history |
| `catalogue.changed.v1` | ingestion or an offer edit | `search.catalogue-version` | retire cached matches |
| `promotion.allocated.v1` | an allocation commits | none yet | |

Envelope: `{ id, type, occurredAt, correlationId, payload }`.

## Delivery guarantees

1. The event row is written in the same transaction as the change (`platform.outbox`).
2. The worker publishes pending rows and marks them only after the broker confirms. A crash in between publishes twice.
3. The consumer records `(consumer, event id)` in the same transaction as its effect, so a repeat does nothing.

Delivery is therefore at least once, and the database effect happens once. Work after commit (assignment, cache version) may repeat and is written to tolerate that.

## Order and failure

- Events can arrive out of order. Order events carry a full snapshot, so any of them can create the delivery row, and cancellation is final. `delivery.status_changed` that arrives early fails and is retried.
- A failure is retried after 2 seconds, up to 6 attempts, then moved to `<queue>.dead`, kept 14 days. A message that cannot be parsed goes there at once.
- With RabbitMQ down, events wait in the outbox and nothing is lost.

To replay dead letters after a fix, move them back to the main queue with the RabbitMQ shovel or management tools; processed events are skipped.
