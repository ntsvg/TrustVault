# Module 4: Frontend

React 19, Vite, Tailwind CSS 4 and TypeScript, in `web/`. The backend (Module 3) was **not changed**:
`server/`, `docs/MODULE-1..3.md`, `.env.example` and all migrations are byte-identical to the Module 3 delivery.
The only new runtime dependency is `react-router-dom`; the rest are test tools (Vitest, jsdom, Testing Library).

## Screens

| Route | Screen | Notes |
| --- | --- | --- |
| `/` | Landing | Branding, explanation, Log in / Register |
| `/register` | Registration | Name, email, password, confirmation; client validation; shows the **email addresses are not verified** warning |
| `/login` | Login | Loading and error states, "session ended" notice, returns to the page you came from |
| `/dashboard` | Documents | Owned, shared and administered documents with relationship and level badges; filters; loading, empty, error and retry |
| `/upload` | Upload | PDF/PNG/JPEG, 10 MB; drag and drop; real progress bar; cancel; server errors (for example more than 50 pages) shown as sent |
| `/documents/:id` | Details | Metadata. View, Download and Delete buttons follow the server's `access` flags. Sharing, Delegated admins and Audit history appear only when the server returned the permission and admin lists |
| `/documents/:id/view` | Secure viewer | One watermarked server-rendered page at a time; keyboard arrows; renews an expired view session; "Access ended" when the server refuses |
| `/profile` | Profile | User info, log out, log out everywhere (confirmed) |
| `/admin/audit` | Global audit | List, load older, verify chain, anchor. The link is shown to global admins; the server decides (403 shows "Not authorized") |

Sharing requires ticking "I have confirmed this address belongs to the person" and shows the verification warning.
Revoke, remove admin, delete and log-out-everywhere all ask for confirmation first.

## How the guarantees are kept in the UI

- **G1 server is the authority.** Route guards and hidden buttons are convenience only. Every action is sent to the
  server, and a 403/404 is shown as such. Roles from the browser are never used to authorize anything.
- **G2 revocation.** Every page image is a fresh authenticated request. A 404 on a page triggers one new view session;
  if the server refuses it the viewer clears the image, revokes the in-memory URL and shows "Access ended". A 401 anywhere
  clears the session in the UI and goes to login.
- **G3 VIEW is not DOWNLOAD.** The viewer only calls `POST .../views` and `GET .../pages/:n`. It never calls `/download`
  (asserted in unit tests and in the live browser check). The Download button needs `access.canDownload`, and the server
  checks again.
- **G4 admins.** Appoint/remove admin controls are rendered only for the owner; a delegated admin sees a note. A delegated
  admin gets no View or Download button, and the server refuses the viewer URL if typed.
- **G5 audit.** Entries are shown exactly as returned. There is no create, edit or delete of audit data anywhere.
- **Session.** The cookie is HttpOnly and never touched by JavaScript. The CSRF token lives in a module variable only (not in
  `localStorage`, `sessionStorage`, IndexedDB or a service worker). All requests use `credentials: "include"`, and
  `cache: "no-store"`. State-changing requests send `X-CSRF-Token`; the browser adds the `Origin` header itself.
- **No public or signed URLs.** Page images and downloads are fetched with the cookie into a `Blob` and shown through a
  short-lived `blob:` URL that is revoked when replaced or on leaving the page.

## API integration (all real Module 3 routes; none invented)

Everything goes through `web/src/api/client.ts` (fetch wrapper, errors, CSRF, upload with progress) and
`web/src/api/endpoints.ts` (one function per route). Types are in `web/src/api/types.ts`.
`register`, `login`, `me`, `logout`, `logout-all`; `documents` list/get/upload/delete/download/audit; `permissions` PUT/DELETE;
`admins` PUT/DELETE; `views` POST and `pages` GET; `admin/audit` GET, `verify`, `anchors`.
`POST /api/admin/audit/verify` returns the report body with HTTP 409 when the chain is broken; the client reads that body.

### Contract gap (not changed)

Document responses contain only `ownerId`, not the owner's name or email, so the UI shows "You" or "Another user (ID …)".
Smallest safe fix, if wanted later: add the owner's `displayName` to the document metadata response. This was **not** done,
because the brief says not to change the backend.

## Tests

Run `npm run test:web`. Tests mock `fetch` at the network boundary and fail if the UI calls a route the test did not declare.

| File | Covers |
| --- | --- |
| `validation.test.ts` | email, name, password (character count like the server), upload type/size |
| `client.test.ts` | credentials, no-store, CSRF only on unsafe methods, nothing in web storage, logout clears token, network/429/400/non-JSON errors, 401 handler, 409 verify body |
| `auth-pages.test.tsx` | protected routes, loading, expired session, admin link, login and registration validation and errors, warning shown, logout and logout-all |
| `documents.test.tsx` | dashboard loading/empty/error/filters, VIEW vs DOWNLOAD UI, blob download, owner vs delegated admin, appoint with CSRF, share confirmation, revoke confirmation, delete, 403/404, audit display, viewer page flow, revoked while viewing, expired view session, no access, server error |
| `upload.test.tsx` | client type/size refusal sends nothing; server refusal message shown |

### Results (executed in the build sandbox, 2026-12-10)

- Web tests: **63 passed, 0 failed** (5 files).
- Server tests (unchanged): **279 passed, 0 failed** (22 files), PostgreSQL 16.
- TypeScript: `tsc` clean for web (and server).
- Production build: succeeds (`web/dist`: about 312 kB JS, 97 kB gzip, 22 kB CSS).
- Live browser check (`web/e2e/live-check.mjs`, Chromium, real backend, real PostgreSQL, Vite dev server): **30/30** checks passed.
  It covers registration, login, HttpOnly cookie, upload, appointing an admin, sharing with identity confirmation, VIEW pages as
  decoded PNG blobs, no `/download` request and no off-origin request, revocation while viewing, DOWNLOAD of the real bytes,
  delegated admin limits, global audit verify, non-admin refusal and logout.

## Limitations and known issues

- Not verified here: Supabase storage, Docker Compose, and a deployment host (still open from Module 3; Module 5).
- The live check ran with in-memory storage and the Vite dev server, not a production build behind HTTPS.
- Only Chromium was tested. No automated accessibility audit was run; labels, focus styles, dialog focus trap and keyboard
  navigation are implemented and unit-tested only where noted above.
- A static production host must send CSP and other security headers itself; the Vite dev server does not.
- Downloads are held in memory as a Blob before saving (fine for the 10 MB limit).
- The viewer shows one page at a time and renews its view session only when a page request fails.
- Client validation is only for quick feedback; the server repeats every rule.
- Registration rate limiting is strict; repeated registrations from one address are refused with a clear message (observed during testing).
- Email addresses are not verified (documented limitation); the UI says so on registration and on sharing.
