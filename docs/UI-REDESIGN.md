# UI redesign (frontend only)

Scope: `web/` only. `server/src` and `server/prisma` are byte-identical to the pre-redesign copy
(the only difference is the git-ignored generated Prisma client). No routes, auth, authorization,
CSRF, session or business logic changed.

## What changed
- Design system in `web/src/index.css` (Tailwind v4 `@theme` tokens): midnight navy surfaces, electric blue + violet accents,
  glass/panel/gradient utilities, reduced-motion support, visible focus ring. System fonts only.
- New components: `icons.tsx`, `Vault.tsx` (SVG shield/keyhole, particles), `AuthShell.tsx`, `DocIcon.tsx`.
- Login/Register: full-screen split layout with animated vault visual; show/hide password toggle.
- Layout: sidebar + top bar, mobile off-canvas drawer.
- Dashboard: stats and access overview computed from real data, card/table toggle, filters.
  Admins also see "Recent platform activity" (existing `GET /api/admin/audit`).
- Documents: file-type icons, drag-and-drop upload, capability card, watermarked viewer toolbar.
- Sharing: "View only" vs "View + Download" badges and explainers; audit timeline with SUCCESS/DENIED/FAILED/NOOP badges.

## Integration changes (only one)
- `api/endpoints.ts`: `admin.audit` accepts an optional abort `signal`.

## Design decisions
- Production CSP unchanged: no external fonts, no `data:` images, no inline scripts; all visuals are inline SVG/CSS.
- The reference image's "Continue with Google/Facebook" buttons were omitted: no such backend feature exists.

## Checks executed (2026-12-13)
- `tsc` clean; web tests 63/63; production build OK.
- Live browser run against the real backend with the production CSP: 30/30, no console errors.
- Two test edits only: logout assertion (login page has no "Log in" link) and an extra audit mock.
Not verified: other browsers, automated accessibility scan, docker/Supabase/Caddy.
