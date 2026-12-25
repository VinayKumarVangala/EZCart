# CachePolicyAnalyzer in EZ Cart

Internals, alternatives and results: [component README](../../packages/cache-policy-analyzer/README.md).

EZ Cart has two cache levels with different jobs:

| Level | Holds | Eviction |
|---|---|---|
| In process | product names, brands and categories, 1,000 entries | SIEVE, from this package |
| Redis | search matches and home page data, with a time to live | Redis `volatile-lru`; this package has no part in it |

Prices, stock and distances are read from the database on every request.

The discovery service records its real product lookups. In the DEV panel, "Compare" replays them through every policy and the theoretical optimum, using live data.
