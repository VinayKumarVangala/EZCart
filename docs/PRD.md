# Product requirements

EZ Cart lets people buy from stores near them. It serves four groups.

| Actor | Can do today |
|---|---|
| Customer | Choose an area, browse categories, search with typo correction, compare nearby stores for one product, order from one store, follow and cancel an order |
| Merchant | Set up a store, add or update up to 500 products at a time, change price, stock and listing, accept or decline orders, request promotions |
| Delivery partner | Go online at a location, receive the nearest order, mark it picked up and delivered |
| Administrator | Approve and suspend stores, review campaigns, choose featured products, see platform status, open the DEV panel |

## Rules

- A cart and an order belong to one store. Payment is cash on delivery.
- A store must be approved before customers can see or buy its products.
- Stores within 10 km are searched. Products nobody nearby stocks are shown last, marked unavailable.
- An order is refused if its price or stock changed; the customer reviews and orders again.
- Customers can cancel until the store accepts. Cancelling returns the stock.
- A partner carries one delivery at a time and must be within 8 km of the store.
- Sponsored products are labelled, must be in stock nearby, and never replace organic results.
- One campaign per store can be featured per run, and a campaign never spends more than its budget.

## Not included

Online payment, refunds, ratings, photographs, chat, route planning, notifications outside the app, email verification and password reset. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
