# CampusFind production readiness

## Current release gates

Report photos and category art load automatically. No client setting or data migration is required for this display change. The owner visibility check uses the same public filter as Browse. A successful local simulation cannot establish how many reports exist on the production database.

The staff workspace and student review pilot are disabled by default. Complete [staff verification](OPERATIONS.md#staff-pilot) and [review procedures](OPERATIONS.md#student-review-pilot) in staging before any activation. Check the four migration versions, the approved owner, the email sender, the appeal process and the ability to restore access. Retain direct API mode until the hosted proxy has separately passed its acceptance checks.

## Repository audit

CampusFind serves the University of Ibadan through one Next.js App Router page and a persistent Express 5 service. The client uses React, Tailwind and shared campus CSS. Navigation, onboarding and theme selection live in the client shell. Express scopes MongoDB records to the campus binding. Mongoose models hold session state, reports, claims, handovers, notifications, profiles and community data. Private files are managed through the API, with short-lived signed storage redirects. Workers for matching, report announcements, push and pickup finalisation run inside the API process.

| Area | Confirmed in the baseline | Readiness concern |
| --- | --- | --- |
| Identity and privacy | UI and DLC email rules, email verification and reset, access and refresh cookies, campus profile visibility, account deletion review and scoped roles | Concurrent refreshes can race. A cached local account can outlive its session. Live Brevo delivery and third-party cookies still need browser and provider verification. |
| Reports and media | Guest browsing, pagination, landmarks, category art, local drafts, submission IDs, photo validation and normalisation, manual photo redaction, edit, resolve, trash and restore | Report uploads depend on a separate host. Drafts retain the supported public fields. Private evidence access and S3 permissions still need verification on the deployed stack. |
| Matching and recovery | Baseline scoring, photo fingerprints with consent, optional model adapters, labelled evaluation, dismissal reasons, claims and evidence review, private chat, desk pickup, handover and recovery confirmation | Search submits typed terms to MongoDB text search and recognises exact campus aliases. Calibration needs consented real cases. Cross-report suggestions and case outcomes should reuse existing reports and handovers. |
| Campus and notifications | Status, following, people discovery, studies, forum, private and campus chat, typing state, read receipts, moderation, alert sound, saved searches, inbox and optional Web Push | Existing pollers refresh even when some views are inactive. Campus announcements fan out into per-account inbox records. Push eligibility and delayed delivery need production device checks. |
| Administration | Staff claim and pickup queues, moderation and appeals, account deletion review, recovery overview, agenda and aggregate matching feedback | Operational metrics, exports and staff provisioning need separate review. Existing reporting-window totals cannot be divided to calculate a cohort recovery rate. |
| Web and deployment | Next build, Node 22 CI target, theme persistence test, install manifest, static offline navigation fallback | Missing frontend API configuration activates fixtures. Metadata can point at localhost. The first request can time out while Render wakes. The production command repeats index and legacy backfill work on restart. |
| Repository and tests | Main builds and the isolated API recovery scenario pass. Previous cleanup removed retired frontend tooling. Package scripts include optional AI, archive, storage, pilot and infrastructure checks. | CI skips MongoDB integration. Render and Vercel smoke checks, live email/storage checks and responsive browser regression coverage are separate gaps. Review large legacy demo assets, client startup work and unused styles with measurements before removing them. |
| New recovery features | Existing public profile QR, report landmarks and configured pickup desks provide components to reuse | Private belongings, revocable recovery tags, location reporting stations, a privacy-preserving hotspot view and approved transport-partner reporting need implementation. |

## Measure recovery

The administrator overview uses a cohort of unique, non-sample lost report IDs published in the selected UTC reporting window. It excludes rejected reports. Moderation can reject abusive or confirmed duplicate entries. The window ends early enough to give every report 14 days of follow-up. Its numerator is the subset linked to a handover completed within 14 days of the report, with both parties' confirmation or a verified staff pickup. Divide by the eligible cohort size and show the counts alongside the rate. Self-reported returns have their own total.

Track time to publish, first eligible match and confirmed return. Use separate success rates for verification, sign-in and report or image submissions. Store aggregate measurements and timestamps without ownership clues, messages or personal details. See the [supervised pilot](PILOT.md) for measuring assisted and unassisted completion.

See [implementation progress](IMPLEMENTATION_PROGRESS.md) for baseline results and phase status.

## Release checklist

| Area | Status | Release evidence or remaining check |
| --- | --- | --- |
| Configuration, SEO and demo separation | Implemented and locally tested | Direct production URL, explicit local demo, configuration fallback, public metadata and private cache rules. |
| API readiness, migration and proxy | Implemented and locally tested | Read recovery and single-write behavior, versioned migrations and loopback proxy. Apply and verify the ledger on Render. Verify the optional proxy in Vercel Preview before activation. |
| Accounts, reports, matching and recovery | API workflows locally tested | Verify live school email delivery, cookie behavior, signed Supabase media, claiming, pickup and completion with authorised test users. |
| Email and Web Push | Requires external verification | Existing Brevo and push paths have isolated tests. Activation and delivery require sender, quota, VAPID and physical-device checks. Optional recovery and account email templates and preferences are deferred. |
| Mobile experience, offline and image handling | Partially implemented | Public drafts, resized uploads and offline cache lifecycle are implemented. Browser matrix, offline submission queue, upload percentage, thumbnails and automatic redaction remain open. |
| Recovery discovery | Partially implemented | Duplicate warning, related-report checks, typo and location handling, consented matching and existing explanations. Freshness reminders and real-world matching calibration remain open. |
| Staff and operations | Partially implemented | Existing roles, queues and moderation plus cohort analytics, CSV and reviewed cleanup. Expanded staff management, PDF, disputes, retention and provider health dashboards require more work. |
| Belongings, QR tags and reporting stations | Implemented behind configuration | Verified student registry, private attachments, linked report history, revocable tags and station labels. Pilot each before enabling the flags or installing signs. |
| Campus hotspots and transport recovery | Deferred | Requires approved landmark coverage and a transport-partner access and operations process. |
| Community | Locally tested in Chromium and the isolated API suite | The browser verified authenticated feeds, refresh, status replay, discussions, replies and People through the proxy and direct localhost. Test the authenticated hosted preview, mobile browsers and moderation before rollout. |
| Support and privacy guidance | Requires institutional review | Help page covers reporting, account access, deletion, privacy and safe handovers. Review terms and publish an approved contact channel. |
| Production deployment | Awaiting external verification | Node 22 CI run, preview sign-in and recovery journey, provider dashboards, hosted smoke check and approved rollout. |

The [deployment guide](DEPLOYMENT.md) includes migration rollback and proxy activation. [Operations](OPERATIONS.md) covers provider capacity, backup, support and credential checks.

## Project owner rollout

1. **GitHub.** Review the local branch, push it for a pull request and review Node.js 22 CI. Run the optional browser smoke job. Merge through the project's release process once the preview is accepted.
2. **Vercel.** Verify the production and preview environment scopes. Keep the direct API base for the first release. Exercise preview cookies, multipart uploads and media redirects before activating a same-origin configuration.
3. **Render.** Keep the existing start command for the first release. Check `/ready` and verify the migration ledger and indexes. Apply the simpler command after this verification. Confirm the trusted ingress chain before changing the IP-based limiter settings.
4. **Atlas.** Confirm the campus binding, permissions for additive index creation and the backup and restore process. Verify the migrations on a disposable copy if historical data needs reconciliation.
5. **Supabase.** Review the private bucket policy and test signed retrieval, upload and deletion of isolated fixture media. Review orphan counts before approving cleanup.
6. **Brevo.** Verify the existing sender, SMTP TLS and quota. Run the connectivity command on the API host and check delivery to a controlled inbox. Configure VAPID only if enabling device push.
7. **Manual checks.** Run the verified owner and finder workflow in staging. Scan the printed QR labels, test mobile browsers and slow connections, and obtain approval from campus locations before enabling station signs. Review the help policies and appoint an approved support contact.
8. **Funding decisions.** Use measured queue age, cold-start delay and provider quotas to decide whether an upgrade is needed. The current code uses the existing hosting and service plans.
