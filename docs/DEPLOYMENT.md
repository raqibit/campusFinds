# Deploy CampusFind

The two live services deploy from `raqibit/campusFinds`, branch `main`, with the repository root as the project directory. Keep the current direct setup during staging validation.

## Vercel frontend

| Setting | Value |
| --- | --- |
| Framework | Next.js |
| Node.js | 22.x |
| Root | Repository root |
| Install | `npm ci` |
| Build | `npm run build` |
| Output | Next.js framework default |
| Production domain | `https://ui-campusfinds.vercel.app` |
| API base | `https://campusfind-api-c0x0.onrender.com/api` |

Set public variables at build time using the [environment reference](ENVIRONMENT.md). Preview deployments can point to an isolated preview API with explicitly allowed origins. Preview metadata sets `noindex`. Private APIs and query-linked screens carry an indexing exclusion header. Keep access control on the API.

Only the repository root deploys to Vercel. Keep the unused `campusfinds-server` project disconnected from GitHub. Render builds the Express API from the root package.

The PR #3 handoff describes a sample preview with `CAMPUSFIND_PREVIEW_FIXTURES=true` and no API URL. That mode has no authenticated Community, database history or upload service. Use fictional details. Never promote a sample preview to production. Build production from `main` with its production variables after approval.

### Authenticated branch preview

1. Use an isolated API with a separate MongoDB database, signing secret, private test bucket and controlled mail destination. Set its `CLIENT_ORIGIN` to the exact browser origin, for example `https://campusfinds-git-stabilization-production-raqibit.vercel.app`. Set `AUTH_COOKIE_SAME_SITE=lax`. Keep `API_PUBLIC_URL` on the API origin.
2. Scope Vercel settings to Preview and the `stabilization/production` branch. Set `NEXT_PUBLIC_SITE_URL` to that same browser origin, `NEXT_PUBLIC_API_BASE_URL=/api`, `API_PROXY_TARGET` to the isolated HTTPS Express origin, and both `CAMPUSFIND_PREVIEW_FIXTURES` and `NEXT_PUBLIC_DEMO_MODE` to `false`. Rebuild. The target must have no path and cannot be a frontend alias.
3. Open the stable branch URL. Check `/ready` for a JSON readiness response. In a fresh browser with third-party cookies blocked, sign in and check that `/api/auth/me`, `/api/statuses` and `/api/forum/threads` succeed on the same origin. Reload and sign out. Follow the [preview checks](TESTING.md) for uploads and recovery.
4. Keep the production direct settings during this trial. Direct cross-site cookies can be blocked even with `SameSite=None`. A preview with no isolated backend can demonstrate layout only. Never add wildcard preview origins to a live API.

## Render API

| Setting | Value |
| --- | --- |
| Service type | Web Service, Node.js |
| Node.js | 22.x from the repository engine setting |
| Root | Repository root |
| Build | `npm ci --include=dev && npm run server:build` |
| Health check | `/ready` |
| Public origin | `https://campusfind-api-c0x0.onrender.com` |
| Start command for initial release | Existing command shown below |

```sh
export API_PUBLIC_URL="$RENDER_EXTERNAL_URL" && npm run db:migrate && npm run server:start
```

Deploy this command once with the versioned runner and wait for `migrations_complete` and `api_ready` in Render logs. Confirm readiness and verify the ledger and declared indexes with `npm run db:migrate -- --check` from a trusted operator environment connected to that database. The first run stamps the existing schema after idempotent index and backfill work. Later runs read the migration ledger.

After that production check, the equivalent simplified command is:

```sh
export API_PUBLIC_URL="$RENDER_EXTERNAL_URL" && npm run server:start
```

The API also accepts Render's `RENDER_EXTERNAL_URL` when `API_PUBLIC_URL` is unset. The server applies pending migrations before reporting ready. It uses an exclusive renewable MongoDB lease. Completed versions bypass backfills and index creation. Keep the Atlas identity able to create the declared indexes for future releases. Repeated startups require an indexed ledger read.

### Migration recovery

Keep an encrypted, tested backup before the first production application. If the migration exits with `MIGRATION_LOCK_BUSY`, check whether another deployment is still running. The lease expires five minutes after its last renewal. Allow that period after a terminated process, then retry. If `HANDOVER_RECONCILIATION_REQUIRED` is logged, review the active handover's report reservations in a protected operator session and reconcile the case before retrying. An index conflict requires reviewing duplicate records and the index definition before the next attempt.

The first migration adds the `campusfind_migrations` ledger using its built-in unique `_id` index. It applies the existing handover and forum backfills. The second creates the private belongings collection and its owner, attachment and tag indexes. It also adds indexes for report media and belonging history. Both versions preserve the campus binding, report IDs and historical records. Any retrospective expiry requires a separately reviewed operation.

Leave the belongings and recovery tag flags off until the deployment checks pass. To trial them, enable `FEATURE_BELONGINGS=true` on the API, verify a student can privately store and retrieve a fixture photo, then enable `FEATURE_RECOVERY_TAGS=true`. Scan a downloaded label using a separate device, verify that the notice reaches only its owner, test replacement and deactivation, and review the result before opening access. Disable the flags to hide the feature and return tags to the unavailable state.

Configure `CAMPUS_REPORTING_STATIONS` with existing landmark IDs only after the relevant campus locations approve signage. An administrator can download each label from Recovery overview. Verify that a scan opens a found report with the intended location. Remove the ID to retire its link.

Rollback the application using the previous deployment in the host dashboard. Retain the migration ledger and additive indexes. When rolling back to an old binary, restore its documented start command. Restore data from backup only after reviewing what changed and obtaining approval.

## Optional same-origin API proxy

Set these in a preview environment first. Use an isolated backend and an exact preview origin in its `CLIENT_ORIGIN`.

```dotenv
NEXT_PUBLIC_API_BASE_URL=/api
API_PROXY_TARGET=https://campusfind-api-c0x0.onrender.com
```

When `NEXT_PUBLIC_API_BASE_URL=/api`, the build requires a valid `API_PROXY_TARGET`. A direct deployment can still lose its session in browsers that restrict cross-site cookies. For a hosted test use a dedicated staging API, database, mail sink and storage bucket. Allow only the exact test frontend origin. Keep sample fixtures off during the session test.

Before live activation, verify a fresh sign-in, `GET /api/auth/me` for that user, Community topics, threads and status responses with third-party cookies blocked. Reload, check refresh and log out. A successful refresh returns 204. Check that a subsequent profile request returns 401. Verify that private responses use `Cache-Control: private, no-store`. The sample preview alone cannot complete this check.

The production API origin above is the intended target after preview testing. Next.js external rewrites forward `/api/*`, `/ready` and `/health` to one configured origin. The rest of the site's routes stay local. Use `https://` with a hostname only. Local `next dev` also accepts loopback HTTP. Keep CDN response caching off for rewritten API paths. The service worker only caches the static offline page.

Validate both HttpOnly cookies, refresh, logout, multipart report images and evidence, query parameters, signed media redirects and network cancellation. Verify whether the nearest trusted ingress updates the client IP in each mode before changing `TRUST_PROXY_HOPS`. Direct API access remains available, so increasing hop count for the proxy path alone can let a shorter path supply an IP header.

The proxy uses routing rewrites. Vercel documents a 4.5 MB default request limit for Functions. Test request sizes and long responses against the actual rewrite deployment because the routing layer has its own behavior. Local Next allows a 90-second upstream timeout in proxy mode. Verify the hosted timeout and cold-start recovery on a preview. CampusFind has an 8 MiB API upload limit. Check representative small and maximum-size uploads in the preview before switching live. [Vercel external rewrites](https://vercel.com/docs/routing/rewrites) · [Vercel Functions limits](https://vercel.com/docs/functions/limitations)

Use `AUTH_COOKIE_SAME_SITE=lax` when all browser requests and callbacks are same-origin. The current direct deployment needs `none`. A proxy deployment starts a new browser session tied to the frontend host. If Apple is enabled, register `https://<frontend>/api/auth/oauth/apple/callback` with Apple and align `AUTH_CALLBACK_URL`. The current Apple setting is off.

To roll back, restore the absolute API base, remove the proxy target, restore `AUTH_COOKIE_SAME_SITE=none` and the former OAuth callback if applicable, redeploy both changed services, and sign in again as needed.

## GitHub release

1. Push the dedicated development branch and open a pull request when authorised.
2. Require passing CI under Node.js 22. Include both builds and the disposable MongoDB integration suite.
3. Run the preview acceptance checks in [testing](TESTING.md).
4. Merge through the configured review workflow. Verify the deployed commit in Vercel and Render and smoke-test public availability.
5. Review provider deployments together when a change touches dependencies, the lockfile, shared types, configuration or build scripts. Start with both deployments enabled. Introduce path filters only after documenting all shared inputs and verifying the affected host still rebuilds.
