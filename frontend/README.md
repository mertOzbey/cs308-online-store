# CS308 Frontend — Sulina Exclusive

React + Vite storefront for the Sulina Exclusive cosmetics shop.

## Stack (SCRUM-64 / SCRUM-65)

- React 19
- Vite
- Bootstrap 5
- React Router
- Bootstrap Icons

## Setup

```bash
cd frontend
nvm use   # Node 24 (see .nvmrc)
npm install
npm run dev
```

App runs at `http://localhost:5173`.

## Scripts

SCRUM-54 adds `components/RoleRoute.jsx` for role-specific screens. Pass the
session-backed `account` and an explicit `roles` array. Undefined accounts render
a loading state; guests go to login with their path/query preserved; disallowed
roles see an access message. Product manager pages use this shared boundary and
checkout requires CUSTOMER. Backend authorization remains mandatory; the UI
guard does not grant API access. Sales/support workspaces are separate features.
Existing product-manager routes retain their home redirect for disallowed roles;
other callers can use the default access message or pass `forbiddenTo`.

SCRUM-15 adds the read-only **My profile** page at `/profile`. Signed-in
customers can view their name, email address, and home address. The page reads
`/api/auth/me` using the current session, regardless of URL parameters.
Guests are sent to sign in and returned to the profile; staff cannot access it.
An expired session prompts sign-in, while a temporary account service error can
be retried from the page.

| Command           | Description              |
|-------------------|--------------------------|
| `npm run dev`     | Start Vite dev server    |
| `npm run build`   | Production build         |
| `npm run preview` | Preview production build |

## Structure

```
src/
  components/   # Navbar, Footer (SCRUM-65)
  pages/        # Route pages for layout demo
  styles/       # theme.css (Sulina brand tokens)
  App.jsx       # Main layout + routes
  main.jsx      # Bootstrap + Router bootstrap
public/
  brand/        # Sulina Exclusive web brand kit
```
