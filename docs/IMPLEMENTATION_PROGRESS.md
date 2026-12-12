# Production stabilisation progress

Work is on the local `stabilization/production` branch, based on `5d5f32c`. Use this checklist with [production readiness](PRODUCTION_READINESS.md) and the test commands in [testing](TESTING.md).

## Baseline

| Check | Result at 5d5f32c |
| --- | --- |
| Clean `npm ci` in a separate directory | Blocked. Offline cache lacked tarballs. The network attempt failed with EACCES. |
| `npm run lint`, `npm run typecheck` | Passed. |
| `npm run server:build`, `npm run build` | Passed. |
| `npm test` | 29 passed, 1 integration entry skipped by design. |
| `npm run server:test:integration` | 25 passed, 0 failed. |
| `npm run test:web` | 2 passed, 0 failed. |
| Live frontend, `/health`, `/ready` | Unreachable from this session. The owner previously verified readiness and guest browsing. |

The Windows workspace has Node 24.18.0 and installed dependencies compatible with the existing lockfile. Node 22 remains the CI and deployment target. Tests pointed to a disposable loopback MongoDB database with outbound email disabled. The Windows sandbox required a test-only preload for the account lookup used by tsx.

## Implementation and next verification

| Phase | Changes in this branch | Open release work |
| --- | --- | --- |
| 1. Production stabilisation | Explicit frontend config, demo and maintenance modes, safe metadata, shared 75-second readiness and read recovery, fixed upstream proxy, migration ledger, Render origin fallback and CI checks. | Run Node 22 CI. Verify the ledger on Render. Test the proxy at Vercel's actual ingress. |
| 2. Core workflow | Isolated MongoDB and S3 protocol tests, guarded OTP issuance, STARTTLS templates and safe errors, atomic refresh, sign-out across devices, privacy and recovery coverage. | Run a controlled pilot with Brevo, Supabase, verified sign-in and real device notifications. |
| 3. Mobile and performance | Device draft recovery, source-image compression, text-first browsing, cache version cleanup, cancellation and no preflight on ordinary browser reads. | Browser interaction matrix, upload percentage, responsive thumbnails, offline app shell and submission queue, PWA prompts. |
| 4. Recovery intelligence | Landmark-aware search, bounded spelling correction, public related-report checks and baseline evaluation. Existing duplicate warning and manual photo editing remain available. | Freshness reminders, automatic redaction and calibration on consented real recoveries. |
| 5. Operations | Confirmed recovery cohort metric and CSV, request correlation, additive media index, reviewed storage cleanup, provider and incident documentation. | Expanded filtering, PDF exports, staff assignment and role management, dispute workflows and resource dashboards. |
| 6. Recovery tools | Private belongings, signed attachments, linked reports, revocable QR tags and approved station labels. All require API configuration. | Printed label and pilot verification, privacy-preserving hotspot map and approved transport reporting. |
| 7. QA and rollout | Build checks, browser smoke suite and manual CI job, deployment rollback and owner checklists. | Responsive browser runs, public service smoke tests and provider rollout. |

## Local verification

| Check | Result |
| --- | --- |
| Lint, TypeScript and backend production build | Passed with the installed toolchain. |
| Frontend production builds and rendered HTML | Built with the configured direct API and with missing API configuration plus an attempted production demo flag. Both passed two rendered-page assertions. |
| Local production HTTP smoke | Passed for the built home page, robots and sitemap, install manifest, icons, help and no-index headers on shared profiles and recovery tags. |
| Default unit suite | 40 passed, 4 opt-in checks skipped. |
| Opt-in integration suite | 31 passed, 0 failed. Isolated MongoDB databases and controlled SMTP/S3 fixtures. |
| Same-origin proxy | Local HTTP coverage for method, query, request headers, multipart uploads, status, both Set-Cookie headers, no-store upstream responses, redirects and cancellation. Vercel ingress remains a preview check. |
| Matching evaluation | Compiled evaluator ran on the synthetic fixture. The baseline achieved 4 relevant candidates among 7 top-three suggestions, with recall@3 of 1.0 for the five held-out queries. Both scoring versions had the same result at 60/75. This small synthetic set supports retaining the current defaults pending real evaluation. |
| Browser smoke | The browser connection was unavailable and a standalone Chromium attempt timed out. The Playwright suite requires optional tools and was blocked locally. |
| Clean dependency install and deployment checks | Registry and live endpoints were unreachable from this session. The installed checkout used Node 24. The workflow and host settings target Node 22. |

During development, the isolated search fixture needed to await its MongoDB text index. The belonging workflow, search and role tests passed after the test setup and membership propagation were corrected. The normal tsx evaluator command hit a Windows account lookup error. Its compiled equivalent completed.

## Review and rollout

The code is in the local `stabilization/production` checkout. See [environment variables](ENVIRONMENT.md) for the full configuration report, [deployment](DEPLOYMENT.md) for the release and schema steps, and [production readiness](PRODUCTION_READINESS.md) for the audit and release checklist. [Operations](OPERATIONS.md) describes costs, provider checks and ongoing maintenance.
