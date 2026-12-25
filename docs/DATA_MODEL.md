# Data model

One PostgreSQL 17 database with PostGIS and `pg_trgm`. The schema is [001_initial.sql](../infrastructure/database/migrations/001_initial.sql), which is the reference for columns and constraints.

```mermaid
erDiagram
  users ||--o{ sessions : has
  merchants ||--o{ offers : lists
  products ||--o{ offers : "sold through"
  orders ||--|{ items : contains
  orders ||--o{ history : records
  partners ||--o{ deliveries : carries
  allocations ||--o{ allocation_items : selects
  campaigns ||--o{ allocation_items : "featured by"
```

References between schemas (for example `orders.merchant_id`) are plain ids without foreign keys, so a schema can move to its own database.

## Decisions

- **Products are canonical, offers are per store.** Two stores selling the same item share one product row, identified by a unique normalised `fingerprint` of brand, name and category.
- **Money is integer paise.** No floating-point amounts are stored or compared.
- **Constraints carry the invariants:** stock cannot be negative, a campaign cannot overspend, an order key is unique per customer, a partner has one active delivery, and an assigned delivery has a partner.
- **Order rows copy names and prices**, so later catalogue edits do not rewrite history.
- **`products.search_ref`** holds the SearchSmart product id. It is null for products merchants add.

## Indexes and the queries they serve

| Index | Query |
|---|---|
| `products_search` (GIN tsvector) | all-words prefix search |
| `products_name_trgm` (GIN trigram) | misspelling fallback, substring suggestions |
| `offers_product` (partial, covering) | offers for a page of products, in one query |
| `merchants_geog` (GiST, partial) | PostGIS fallback for nearby stores |
| `outbox_pending`, `deliveries_searching`, `partners_free`, `campaigns_live` (partial) | small work queues that stay small as history grows |

## Migrations

Numbered SQL files run once each, in order, under an advisory lock, one transaction per file. They are forward-only: undo a change with a new migration, and restore from backup for data loss. Make destructive changes in two releases: stop using the column, then drop it.
