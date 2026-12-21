# Production stabilisation progress

See [production readiness](PRODUCTION_READINESS.md) and [testing](TESTING.md) for the current release checks. Older entries below describe their original revisions.

## Engineering review after the camera release candidate

The review started at `68214f9` with 343 tracked files. The inventory and automated checks covered repository structure, source imports, type safety, unused declarations, response handling, logs and database access patterns. Manual review concentrated on account lifecycle, published reports, matching, notifications, request handling and service shutdown. This was a code review and isolated regression exercise. It cannot establish production latency or guarantee the absence of defects.

- The service now checks unused declarations, unused parameters, missing return paths and accidental overrides at compile time. Failed server builds cannot emit partial output. Web strict checks retain the Next.js generated route validators. Extra unused checks on generated development validators reported framework-owned declarations.
- Authentication validates credentials centrally and isolates OAuth. Report creation and editing share input and media checks. Private report data stays behind an explicit response boundary.
- Match lists no longer read and populate a second set of documents after aggregation. The unread-only notification list shares one count operation. Public report queries reuse a parsed schema. These are reductions in database work by inspection. Measure response times and memory on representative data before adding indexes.
- No new environment variables, dependencies, collection changes or migration commands are required. Restore the previous application revision to roll back. Previously discarded matching features can be recalculated only when the current consent permits it.
- Future review should split the large application state component by workflow, reduce overlapping global styles with visual comparisons, and measure matching performance on high-volume accounts. Keep phone verification and approval as release gates.

## Camera-assisted reporting and recovery

- Regular students can use the exact `stu.ui.edu.ng` email domain with a matric number and email verification. Existing UI and DLC rules still apply.
- The first photo is analysed in the browser at up to 96 pixels on the longest side. Colour and rectangular silhouettes can suggest a wallet, phone, book or ID card. Other scenes may produce only a colour or no suggestion. The finder confirms the details. There is no OCR, external inference service or model download.
- When the category is available the app checks up to 24 recent public lost reports, filtering by type, state, colour and date on the device. These are leads. Existing server scoring, consent and claim rules still apply. No image or private information is sent for this check.
- Nearby search is opt-in. It considers up to three directory landmarks within 400 m, with reported location accuracy of 150 m or better. Selecting a name discards the device coordinates. See [phone tests and sources](TESTING.md#phone-release-check).
- Both reporting flows save public progress across interruptions and pause publishing until the reporter submits while connected. A tab close warning protects volatile fields where supported. The live form retains photos and confidential details in memory.
- **Your activity → Recovery timeline** displays recorded events from discovery through collection. **Admin → Recovery overview** includes delivery counts and confirmed outcomes. See [monitoring](OPERATIONS.md#delivery-and-match-quality).
- Physical phone testing and release approval remain outstanding. These changes require no new provider keys or paid services.

## Found item photography

- The found-item action opens a rear-facing camera when available. Report links and station QR codes start on the photo screen without requesting permission. A gallery picker and text-only path remain available.
- The three steps are photo, details and public review. Images and private clues stay out of saved drafts. ID photos are excluded by default and photo matching requires separate consent. Sign-in is required for publication.
- Local Chromium checks with a simulated camera covered retaking, redaction, permission denial and reachable controls from 320px to 1440px. The isolated session test checked publication, guest sign-in, public retrieval and exclusion of ID images. See [testing](TESTING.md) for physical phone checks.

## Database startup and reset checks

- Development and production share pending migrations, the single-campus binding and a readiness check. Read-only operations cannot create the workspace.
- Isolated integration coverage includes concurrent startup from an empty users collection, a guest feed with zero reports, missing campus and ledger records, restored readiness and surviving foreign references. Storage retention tests protect files created before the workspace.
- No production reset, migration or cleanup is part of the test procedure. See [operations](OPERATIONS.md#after-an-atlas-reset) before enabling a rebuilt workspace.

## API structure and cloud storage

- [x] Separated request routing, named controllers, access checks, error handling, email code issuance and file processing. The frontend and public API paths are unchanged.
- [x] Removed database-backed uploads, development database provisioning, bucket creation and account seeding commands from the application. Test fixtures use the production S3 client with a disposable endpoint.
- [ ] Validate the hosted preview against authorised test services before merging. Retain the existing Atlas connection, private bucket and hosting configuration.

## Student operations and report display

- [x] Removed the optional report image switch and the hook that read browser preferences. Real photos and labelled fallback art continue to load lazily in Browse.
- [x] Aligned API and readiness responses during initial connection and database reconnects. Added startup timings and owner-only aggregate report checks to diagnose missing reports.
- [x] Added an optional student review pilot on top of the managed staff workspace. The API enforces account eligibility, time limits, session revocation, one appeal and independent review. Migration `004-student-review` is additive.
- [x] Exercised the two-session appeal and restore workflow in Chromium using an isolated database and mocked mail. Tested account protections, stale decisions and independent review through the API.
- [ ] Before rollout, review the moderation policy, test the authorised hosted API and verify actual report counts with the owner. Keep both workspace switches off pending approval. No production data was moved.

## PR #3 verification on 13 December 2026

The supplied PR bundle verified against the cached base. The imported head was `b98a950bc7f8df98d6363635200b737f57c14df2`. The results below supersede the earlier local browser and test counts.

| Check | Observed result |
| --- | --- |
| Builds and static checks | Lint, frontend type check, server build and Next production build passed with the installed dependencies on Node 24.18.0. |
| Unit and integration | 47 unit checks passed. Four integration entries skip in the default run. The separate enabled run passed 31 checks against isolated MongoDB, with private media, email test doubles, Community, claims, pickup and confirmed recovery. |
| Startup | Both migrations applied once on a fresh disposable database. A second run applied zero. Verification returned no pending versions, no missing indexes and a valid campus binding. The report visibility check ran without exposing records. No migration was added. |
| Next.js delivery | The HTTP proxy contract passed, including cookies, multipart forwarding, query, signed redirect, no-store and cancellation. Production builds for direct API, proxy preview and sample preview each passed both rendered-page checks. |
| Chromium | Guest recovery after readiness returned 503, dark theme, and a found draft across reload passed. Direct localhost and proxy sessions passed end to end with third-party cookies restricted. Each signed in, restored an expired access cookie without a local hint, posted a status, discussion, reply and found report with image, signed out and verified public media and private detail separation. Browse and Community were checked at 320, 360, 375, 390, 414, 768, 1024, 1280 and 1440px. |
| Configuration | Local templates matched the supplied public origins and provider settings. The server parser accepted the Render template with synthetic credentials and the Render URL fallback. This does not verify hosted values. |
| Open release gates | Network access blocked a clean npm install, remote branch comparison, GitHub Actions and hosted preview checks. Validate Node 22 CI, hosted browser cookies, Atlas visibility, real Brevo delivery to an authorised test inbox, and private Supabase uploads in staging. Firefox, WebKit and physical devices still need testing. |

Direct localhost uses different ports on the same site. The deployed direct domains are cross-site. Use the [authenticated preview procedure](DEPLOYMENT.md#authenticated-branch-preview) before considering a production switch. No merge or live deployment was performed.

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
