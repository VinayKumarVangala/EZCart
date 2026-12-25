# DupCheck in EZ Cart

Internals, alternatives and results: [component README](../../packages/dup-check/README.md).

When a merchant submits products, Catalogue Service computes each fingerprint and asks the filter:

| Filter says | Next step |
|---|---|
| not seen | insert with `ON CONFLICT DO NOTHING`; the unique constraint still decides |
| maybe | look the fingerprint up in the database |

A product that exists is linked to the merchant's offer rather than rejected, so stores can sell the same item. The response counts how many the filter flagged and how many the database confirmed; the difference is false positives, visible in the DEV panel.
