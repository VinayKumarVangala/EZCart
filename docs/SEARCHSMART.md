# SearchSmart

SearchSmart is the project owner's existing search engine, in its own repository beside this one (`SEARCHSMART_PATH`, default `../SearchSmart`). EZ Cart builds and runs it **unmodified**. Its internals are not to be changed without the owner's direction.

## What inspection found

| Area | Finding |
|---|---|
| Stack | Java 21, Spring Boot, with a bundled demo frontend |
| Purpose | autocomplete: ranked completions, typo correction, personalisation, and a linear engine for comparison |
| Structures | radix trie with ranked candidates, response cache, typo fallback |
| Data | generated in memory from a seed: 2,115 products, 100,000 terms. No database |
| Interface | `/api/v1/search/smart`, `/linear`, `/compare`, `/selection`, and a catalogue summary |

Constraints that shaped the integration:

1. **No way to add products** through the interface.
2. **At most 20 results** per query.
3. **Terms point to products loosely.** The brand term "Samsung" leads to an MSI laptop, so its product ids cannot be shown as matches.
4. **User profiles are kept in memory without a limit.**
5. **No licence file.** Its code is not copied into EZ Cart; only the generated catalogue data was exported as seed data.

## How it is integrated

```mermaid
flowchart LR
  Q[Query] --> D[DiscoveryService]
  D --> A[SearchSmart adapter]
  A --> S[SearchSmart]
  S -->|correction, completions, ranking hints| A
  A --> D
  D --> P[(PostgreSQL full-text search)]
  P -->|products that match| D
  D --> R[Hints reorder the matches]
```

- SearchSmart corrects and ranks; the catalogue decides what matches. The reasons are in [ADR 0002](adr/0002-searchsmart-integration.md).
- Products merchants add are found by the database search. SearchSmart does not know them, so they are suggested while typing only when SearchSmart has no completion to offer and the catalogue is asked instead.
- When a signed-in customer opens a product, the choice is sent back for personalisation.

## When it is unavailable

Search and suggestions continue from PostgreSQL, with trigram matching for misspellings. That catches fewer typos than SearchSmart; swapped letters such as "strudy" are missed. Results lose SearchSmart's ranking and personalisation.

## Keeping the data in step

The seed file holds the dataset's seed and term count, and the adapter compares them with the running service. If SearchSmart's data changes, run `node scripts/development/export-searchsmart-catalogue.mjs` and reseed. Until then the ids are ignored and everything else works.

## Suggestions for the owner

None of these has been applied.

| Opportunity | Evidence | Trade-off |
|---|---|---|
| An endpoint to add and remove products | merchants' products are missing from completions | the trie and its cached rankings would need updating while serving |
| Link brand terms to that brand's products | "Samsung" leads to MSI | changes ranking results and the relevance baseline |
| Limit stored profiles | memory grows with each new user | rarely seen users lose their history |
| Add a licence | none found | |
