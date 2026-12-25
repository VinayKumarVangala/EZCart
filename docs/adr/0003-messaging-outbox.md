# ADR 0003: Transactional outbox with RabbitMQ

**Context.** Placing an order must reliably start delivery, and brokers and networks fail.

**Options.** Publish after commit; a transactional outbox; PostgreSQL alone as the queue.

**Decision.** Write events to an outbox in the business transaction. The worker relays them to RabbitMQ, and consumers record processed ids in the transaction that applies the effect.

**Rationale.** Publishing after commit loses events if the process dies in between. PostgreSQL alone would be enough at today's volume; RabbitMQ is the project's stated direction and provides routing, delayed retry and dead-lettering that would otherwise be written by hand.

**Consequences.** At-least-once delivery with effects applied once. Up to 200 ms of added delay from polling. Outbox and processed-event tables are pruned hourly.
