# SCRUM-37: sales manager pricing

Sales managers can list the products they are allowed to price, set the first price
of new products and change the price of listed products from `/sales`.

## Dependency

SCRUM-54 (staff provisioning and shared role guards) is already on `main` through
PR #47. This task reuses its `SALES_MANAGER` role, `requireRoles` guard, React
`RoleRoute` and `npm run staff:create`. No other role system was added.

## Behavior

- `/sales` is a SALES_MANAGER-only page. Guests are sent to login; customers,
  product managers and support agents are redirected home. Signing in as a sales
  manager opens `/sales`. Sales managers get their own navigation (Pricing,
  Storefront); product manager and customer menus are unchanged.
- The page lists `listed` and `awaiting_price` products with name, product id,
  serial number, model, category, current price, stock and status. Products awaiting
  a first price are highlighted and can be filtered. Removed products never appear.
- One price is saved at a time; repeat submits are blocked while saving. The typed
  value is kept after validation errors, failures and conflicts.
- If another manager changed the price first, the page shows the new price and asks
  for a review instead of overwriting it. Removed products disappear with a notice.
  Loading, empty, error/retry, success, forbidden and expired-session states are shown.
- The server enforces the role, trusted origin and price rules. See "Sales pricing
  API (SCRUM-37)" in `backend/README.md` for the contract.

## Prepare a sales manager account

Public registration always creates customers, so create the staff account with the
operator CLI from `backend/`. Do not commit or share the password.

macOS / Linux (zsh or bash):

```sh
cd backend
STAFF_ROLE=SALES_MANAGER STAFF_EMAIL=sales@example.test npm run staff:create
```

Windows PowerShell:

```powershell
cd backend
$env:STAFF_ROLE = 'SALES_MANAGER'
$env:STAFF_EMAIL = 'sales@example.test'
npm.cmd run staff:create
Remove-Item Env:STAFF_ROLE, Env:STAFF_EMAIL
```

Without `STAFF_PASSWORD` the command generates a random password and shows it once.
Running it again keeps the existing account and password.

## Use the pricing page

1. Start PostgreSQL, the backend (`npm start` in `backend/`) and the frontend
   (`npm run dev` in `frontend/`).
2. Open `http://localhost:5173/login` and sign in with the sales manager account.
   The app opens `/sales`.
3. Use "Awaiting price" to find new products from the product manager. Enter a price
   such as `149.90` and choose "Publish with price". The product is listed in the
   storefront and checkout uses that price.
4. To change a listed price, enter the new amount and choose "Update price".
5. If the page reports that another manager changed the price, review the shown
   price, adjust your value if needed and save again.

Past orders and invoice PDFs keep the price that was paid.

## Validation

Base `main`: `a73821cc` (merge of PR #47).

- Backend PostgreSQL integration (separate `cs308_test` database, disabled test mailer):
  `node --test --test-concurrency=1 test/salesPricingRoutes.test.js test/deliveryRoutes.test.js`
  — 14/14 passed (sales pricing 7, delivery 7).
- Full backend suite: `npm test` — 229/229 passed, 0 failed.
- Frontend: `npm test` — 178/178 passed (28 files); production build `npm run build` — passed.
- Frontend lint (`oxlint`) — exit 0, no new warnings.
