# Deploy CampusFind

Use the repository root on Node 22. Development and production are sufficient.
For development use a separate named Atlas database, database user, private
Supabase bucket and test email destination. See [environment](ENVIRONMENT.md).

## Production from main

1. Build the single Render API with `npm ci --include=dev && npm run server:build`.
   Start with `npm run server:start`, set `NODE_ENV=production` and use `/ready`
   as the health check. Express reads Render's external URL, connects to Atlas,
   checks the UI campus binding and runs pending migrations before serving traffic.
   A separate migration process at every start is redundant.
2. Set Render's `CLIENT_ORIGIN=https://ui-campusfinds.vercel.app`. Keep database,
   storage, signing and mail credentials on Render. Use `AUTH_COOKIE_SAME_SITE=lax`
   for same-origin sessions. Check the callback URL before enabling OAuth.
3. On Vercel set `NEXT_PUBLIC_SITE_URL=https://ui-campusfinds.vercel.app` and
   `API_PROXY_TARGET=https://campusfind-api-c0x0.onrender.com` in Production.
   Build with `npm ci` and `npm run build`. The browser uses /api. The existing
   public base /api works with the target. A legacy absolute API base on Vercel
   production also resolves to a rewrite. Remove that variable on the next
   configuration update. Conflicting origins fail the build.
4. Keep preview variables separate. For temporary authenticated previews use
   isolated data, an isolated API and an exact preview origin. A sample preview
   has no backend and must omit both routing variables.

## Verify and recover

- Check /ready and /api/reports?limit=1 on both domains. A zero public total
  can be legitimate. On the API host run `npm run db:check` to ping Atlas and
  count visible, sample, trashed, archived and unlinked reports without writes.
  Check the existing database name and Render outbound IP access before changing
  any connection settings. Never guess a new database name to fix an empty list.
- Check sign-in, reload, Community, uploads and sign-out with third-party cookies
  blocked. Verify private evidence remains protected. Disable optional features
  until tested. Retain the previous provider release until the new one is healthy.
- Run `npm run db:migrate -- --check` to verify indexes and migration state.
  Keep a tested backup. For MIGRATION_LOCK_BUSY, check for an active deployment
  and wait for the lease to expire after an interrupted run. For index conflicts
  or HANDOVER_RECONCILIATION_REQUIRED, review the affected records privately.
  Never drop indexes, binding records or the migration ledger as a startup fix.
- If needed, roll back the affected service to its last working build and
  configuration. Preserve Atlas and the private bucket during application rollback.
