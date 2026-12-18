# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Design/UI work:** see [DESIGN.md](DESIGN.md) first — the pattern contract shared byte-identical with `PointSystem_AkoATP` and `Billiards_MyaThida` (button order, nav model, screen shapes, container widths, i18n rules). Shared tokens live in `design/tokens.css`. Both files must stay byte-identical across all three repos — after editing either, copy it to the other two and run `node scripts/check-design-sync.mjs`.

See [README.md](README.md) for stack, routes, roles, and project layout.

## Commands

```bash
npm run dev         # dev server, http://localhost:3000/admin/game/floor
npm run build        # production build
npm run start         # start production server
npm run typecheck     # tsc --noEmit — this repo has no test suite
```

## Zone architecture — read before touching routing, links, or Server Actions

This app is not a standalone site. It is a Next.js multi-zone deployment served
from the futsal app's origin under `/admin/game`, via a rewrite there. Full
rationale and the specific failure modes (trailing-slash redirect loops,
Server Action CSRF origin mismatches) are documented as inline comments in
`next.config.mjs` — read them before changing that file.

Consequences for day-to-day work:

- **Any link leaving `/admin/game`** (to `/admin/apps`, `/admin/staff`, the
  hub's login) must be a plain `<a href>`, never `next/link` — `next/link`
  does not know about the rewrite and the basePath doubles, producing a 404.
- **No browser Supabase client.** All reads live in `src/lib/data/*`, all
  writes in `src/actions/*`, both server-only. Several Myanmar mobile
  networks block `*.supabase.co` outright at the ISP level; server-to-server
  calls from Vercel are unaffected. If a client component needs live data,
  poll with `useAutoRefresh` (`router.refresh()`), not a Realtime channel.
- **Sign-in is not implemented here.** There is no `/login` route in this
  repo — it shipped hardcoded demo credentials and a `<Link>` that
  authenticated nothing, and was removed. Real auth happens on the hub at
  `/admin/login`; this app only reads the resulting session via
  `getCurrentUser()`.
- **No manifest of our own — link the hub's.** `src/app/layout.tsx` sets
  `metadata.manifest: "/pwa/manifest.webmanifest"` (origin-absolute, not
  basePath-relative) and `SWRegister` (mounted in the root layout) registers
  the hub's `/sw.js` at `{ scope: '/admin' }`; the install card is
  `src/components/pwa/InstallAppRow.tsx` on `/account`. The hub's manifest is
  scoped to `/admin` and already covers all three businesses. Do not add a
  second manifest here — a second in-scope manifest on the same origin would
  be ambiguous.
- **Role decides what to show, never what is allowed.** Every mutating
  server action re-checks the caller's role itself; a hidden nav item or
  disabled button is a UX courtesy, not the authorization boundary.

## Points & rewards (`/points`)

Customers earn game points automatically from sessions (`supabase/game-points-migration.sql`, rule on Pricing). The **Points** section manages the rest, like futsal's Loyalty section in the hub: `/points` (requests: approve / decline, owner clears history), `/points/rewards` (+ `/new`, `/[id]`: any staff switches on/off, only an owner creates/edits/deletes), `/points/customers` (+ `/[id]`: list with search, balance, history, corrections with a reason). That list holds only customers with game points; `FindCustomer` opens any registered one by full phone (`find_customer_by_phone`, exact match on purpose, so staff cannot browse). Forgotten customer: `LateCustomer` in the session receipt, rules in `supabase/game-late-customer-migration.sql` (staff add a missing one for 7 days; change/remove/later = superadmin; audited).

- Every read and write is a hub `public.loyalty_*` function (`loyalty-zone-admin-migration.sql` in PointSystem_AkoATP), called with `.schema("public").rpc(...)` from `src/lib/data/points.ts` and `src/app/actions/points.ts`. This zone has no service role and those tables are service-role-only, so the database function does the permission check (game grant; global superadmin for reward edits). Hidden buttons are a courtesy.
- Nav badge: `usePendingPoints` polls `pendingCountAction` every 30 s while visible (no per-render query, no browser Supabase).
- Customers see their game points at `/games/account` on the hub site.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
