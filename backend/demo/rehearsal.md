# SCRUM-106 · Progress demo rehearsal

**Passed on 2 December 2026.** Application tested from main at
`9482587b1e9f597105abdb09a114fb20e4f35079` ([build PR #29](https://github.com/mertOzbey/cs308-online-store/pull/29)).
Chrome ran the production frontend against Express, a fresh PostgreSQL test schema
and a disposable loopback SMTP inbox. Seed data included two customers, one
product manager and five Demo Lamps priced at TRY 12.50 each.

| Screen sequence | Observed result |
| --- | --- |
| Product → guest cart → reload → sign in → checkout | Changed the quantity to two. The cart survived reload, login and a declined mock payment. The decline created no order or email. |
| Checkout → paid invoice → View PDF invoice | Approval created order **1**, total **TRY 25.00**, emptied the cart and left **3** lamps in stock. Chrome opened the PDF link in a new tab and received HTTP 200 with PDF content. The separate email attachment contained the same invoice number, product and total. |
| Manager deliveries → customer history | A separate login for the buyer saw order 1 move from processing to in-transit to delivered. The other customer saw an empty history and received 404 for the buyer’s PDF. History was checked via authenticated `GET /api/orders` because this build has no history-list screen. |
| Delivered product → review form → manager moderation → second customer's product page | Four stars appeared immediately. The other customer saw no approved comment before moderation and saw the submitted text after the manager approved it. |
| Concurrent checkout of a separate last unit | One customer obtained order **2**. The other received 409. Stock reached zero and exactly one sale was recorded for that item. |

## Reproduce

From the repository root, follow the [local setup](README.md) and run:

```sh
npm --prefix frontend test
npm --prefix backend test
npm --prefix backend run demo:regression
```

Results: 117/117 frontend tests, 197/197 backend tests, production build and
1/1 browser rehearsal passed. No critical failure occurred. Order IDs refer to
this disposable schema; on failure the runner reports the step and available
order IDs. No live payment or external email account is needed.
