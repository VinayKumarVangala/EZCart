# AdPack in EZ Cart

Internals, alternatives and results: [component README](../../packages/ad-pack/README.md).

1. A merchant requests a campaign for a product, with cost, value and budget. An administrator approves it.
2. An administrator runs an allocation with a budget and a number of slots.
3. Promotion Service locks the eligible campaigns, calls AdPack with the store as the group, charges the selected campaigns and saves the allocation, in one transaction. The idempotency key makes a repeat return the first result.
4. Selected products are eligible for 24 hours. Discovery shows them, labelled, only when they are relevant and in stock nearby.

If anything in this path fails, organic results are returned without sponsored products.
