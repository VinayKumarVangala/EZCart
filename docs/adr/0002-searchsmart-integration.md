# ADR 0002: Run SearchSmart unmodified behind an adapter

**Context.** SearchSmart is an existing Java 21 autocomplete service. Its internals must not change without the owner's direction. Inspection showed that it generates its own catalogue from a seed, has no ingestion API, returns at most 20 results, and links terms to products loosely: the brand term "Samsung" points at an MSI laptop.

**Problem.** Use its completion, ranking and typo correction while search stays correct and covers products merchants add.

**Options.**
1. Copy its algorithms into EZ Cart.
2. Add an ingestion API to SearchSmart.
3. Trust its results as the search response.
4. Use it as a ranking and correction signal, and let the catalogue decide what matches.

**Decision.** Option 4. Compose builds the owner's checkout as it is. The adapter returns completions, a corrected query and product ids as hints. PostgreSQL full-text search finds the matches, and the hints reorder them.

**Rationale.** It needs no change to SearchSmart, never shows a product that does not match, and includes merchants' products. If SearchSmart is down, the same database query still answers.

**Consequences.** Products added by merchants are searchable but do not appear in SearchSmart completions. Product ids are valid only for the seeded dataset, so the adapter checks the seed and size and otherwise ignores ids.

**Rejected.** Option 1 duplicates working code, and the repository has no licence file. Option 2 is the best long-term answer and needs the owner's approval. Option 3 returns wrong products.
