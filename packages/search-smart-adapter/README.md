# SearchSmart adapter

The only code in EZ Cart that knows SearchSmart's HTTP interface. Inspection notes and design: [docs/SEARCHSMART.md](../../docs/SEARCHSMART.md).

| Method | Returns |
|---|---|
| `search(query, userId, sessionId?)` | corrected query, completions and ranked product ids; `null` if SearchSmart is unavailable. Never throws |
| `recordSelection(userId, productRef)` | nothing; best effort |
| `compare(query)` | metrics from both SearchSmart engines, for the DEV panel |

- Responses are validated; an unexpected shape counts as a failure.
- Each call has a timeout. After 5 failures a circuit breaker stops calls for 5 seconds.
- Product ids are used only if SearchSmart reports the dataset EZ Cart was seeded from.
- User ids leave as a keyed hash. Guests all use SearchSmart's neutral `anonymous` profile.

Tests run against a stub, and against the live service in the components integration suite.
