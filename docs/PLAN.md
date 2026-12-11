# CampusFind implementation plan

## Recovery pilot and dissertation delivery plan

The pilot should answer one question. Can a University of Ibadan member find a plausible report, prove ownership privately and complete a return, even after a connection drops? Measure completed handovers, time from report to return, and how often someone needs staff help. Use counts and durations for the pilot. Keep evidence text, locations and message bodies out of analytics.

| Delivery order | Work | Acceptance check |
| --- | --- | --- |
| 1. Reporting on unreliable connections | Preserve the current screen, show connection status inside sign-in, retry reads after a readiness check, and keep a tab-scoped public report draft. Give each draft a stable submission ID. | Interrupt sign-in and a report upload on mobile. Restore the connection. Input survives in the open form. Refresh and reopen Post to recover public fields. Two simultaneous publish attempts for one draft produce one report and one matching job. |
| 2. Search filters and maps | Extend the existing reports endpoint with event-date range, status and a separate landmark filter. Apply the same filters to the list and a map of approximate report positions. Keep reports without coordinates available in the list. | A student searching for keys can narrow by library and date together, switch views without losing filters, and finish using a keyboard or with the map unavailable. |
| 3. Claim checks and competing claims | Add structured private questions, store the rule version and results, and group active claims by found report. Show contradictions, competing claims and requests for additional evidence to reviewers. Start by recommending a decision to staff. | Two credible claimants for one item appear in one review. Concurrent approvals can schedule only one handover for that item. The final release has a named reviewer and reason. Review pilot decisions with campus security before enabling any automatic preliminary approval. |
| 4. Report moderation and audit | Add item flags, reasoned rejection, appeal and overdue-report queues. Link each decision to its case history with actor, time, previous state, new state and reason. Add a delivery-failure queue when a channel records failures. | A reviewer can handle a flag, another authorised reviewer can trace or reconsider the decision, and an ordinary member can see only the outcome relevant to them. |
| 5. Controlled live chat | Agree with campus security on which claim state opens chat. For the dissertation flow, open it after approval. Enforce the rule on history, send and live delivery. Use server-sent events for incoming messages, retain idempotent POST for sending, and reconnect from a message cursor. Set the case retention period with the institution. | After an outage both participants see each missed message once. A closed or ineligible case cannot receive or send new messages. Retention erases expired messages in a test fixture. |
| 6. Matching calibration | Start collecting consented, de-identified labelled pairs during the pilot. Include common lookalikes, sparse descriptions and missing photos. Split the evaluation by physical item, compare the current scoring with weights redistributed over available evidence, and store a scoring version with each suggestion. | Report precision among the first three suggestions, recall, and false alerts per report, broken down by photo availability. Choose candidate and alert thresholds on validation data, then publish held-out results before changing defaults. |
| 7. Institution and staff access | Agree staff eligibility with UI first. Model membership separately from reviewer privileges. Move domain and campus rules into institution configuration, then trial two synthetic institutions across reports, search, media, chat, moderation and background jobs. | An ordinary staff member can report without review privileges. Each institution’s administrators see only their own campus. A second institution can be configured without changing application code. |

### Implementation and pilot handoff

The application now supports the seven recovery stages above. Administrators can review report flags and appeals in the review centre. Claim reviewers see private clue checks and competing claims for the same found item. Approving a claim reserves the reports and opens a participant conversation until both parties confirm the return. Set the retention period before processing real conversations.

Each deployment serves one institution. Configure its name, short name, school email domain, approved staff addresses, database, media bucket and credentials. Run `npm run db:migrate` before serving traffic and rebuild the frontend with the same campus settings. The migration provisions the campus, creates indexes, assigns historical UI forum data and backfills handovers. Rehearse migration against a backup first. A historical duplicate handover requires a reviewer to reconcile the item before the unique index can be built. Workers check the campus database binding before processing jobs.

For matching, run `npm run matching:evaluate` for the synthetic smoke dataset. Pass a labelled JSON file with `npm run matching:evaluate -- path/to/labels.json`. Give every lost and found report for the same physical item the same item ID and split. Each row needs type, item, split, category, title, publicDescription, location.label and happenedAt. The optional imageEmbedding and imageEmbeddingModel describe a usable photo vector. Precision counts correct results among returned suggestions up to rank three. Recall includes all known correct found reports in that split. False alerts are incorrect results above the alert threshold per lost report. Use `--split validation` to tune thresholds, freeze them and run `--split held-out` once. The synthetic set verifies the implementation; campus accuracy still needs consented labels.

The bundled held-out sample includes five lost reports, four with a corresponding found report. Both scoring versions recovered all four among seven returned suggestions. Three suggestions were incorrect and none crossed the alert threshold. This small synthetic result supports keeping the current scoring defaults while collecting campus evidence.

### Pilot checkpoints

Use the [supervised pilot guide](PILOT.md) for task prompts, a blank observer scorecard and the read-only campus return summary.

Run short task sessions with students, a staff member and a reviewer. Ask them to report an item, recover an interrupted draft, find a report and complete a handover without coaching. Record where they stop, completion time and recovery errors. Include a small phone, keyboard navigation, screen-reader feedback and a throttled connection. The proposed first usability target is four of five participants completing each core task unaided. Record the sample size alongside every rate.

Before a wider rollout, measure the dissertation’s two-second API target at an agreed concurrent load, exercise database and media restoration together, and run the cross-campus access checks. Keep the live pilot in the University of Ibadan workspace until staff eligibility, chat access, retention and release authority have institutional owners.

**Source brief:** `CampusFind Master Build Prompt.md` (revised version)  
**Audited:** 2026-11-23

## Current-state audit

The current application already exceeds several assumptions in the supplied
brief:

- The API has private report and claim uploads, image normalization, matching
  jobs, storage cleanup and public-report image redirects.
- The browser client uploads report photos, shows matches and notifications,
  submits claims, opens participant-only case chat, supports handover
  confirmation, renders an admin review queue, and has forum moderation.
- Handover completion requires separate finder and owner confirmation, updates
  report status and notifies both participants.
- School-email verification, password sign-in and password recovery are implemented.
- Validation, rate limits, session handling, role guards, private field
  exclusion and integration tests are already present.

The primary gaps are identity alignment, user profile/settings, report lifecycle,
reward and engagement features, maintainability, CI, and project evidence.

## Constraints and blockers

1. **Identity migration:** exact `ui.edu.ng` and `dlc.ui.edu.ng` eligibility is
   now enforced. Any legacy student account on `stu.ui.edu.ng` needs a support
   migration before sign-in; production rollout requires a communication and
   data-migration plan.
2. **Email delivery:** Production verification and password recovery require SMTP credentials.
3. **Git workflow:** this workspace has no `.git` directory or GitHub remote, so
   branches, issues, pull requests and CI cannot be created from it yet.

## Phase 0 — Foundation and alignment

**Estimate:** 2–3 focused engineering days after the identity-domain decision.

1. Split the large client orchestration file into feature modules without
   changing visible behavior.
2. Remove or justify template-era Cloudflare/Vinext files and retain the
   Next.js/Vercel deployment path.
3. Add GitHub Actions: install, lint, API typecheck, tests and production build.
4. Add an API reference, architecture diagram, changelog, manual smoke-test
   notes and a conventional `npm test` command.
5. Complete a security and API ownership review of every public/private response.

### Phase 0 progress

- Completed: current-state audit, decision log, implementation plan, API
  reference, architecture diagrams, changelog, Next.js/Express-only deployment
  cleanup, GitHub Actions workflow, test command alignment and dependency audit
  remediation.
- Completed the client split. Feature modules own the screens and their forms.
  The app shell owns navigation, session state and shared data.
- Completed: exact UI/DLC identity classification, DLC matric extraction and
  regular-matric review state. Administrative review UI remains part of Phase 2.
- The API ownership and response privacy review remains open.

**Done when:** the client modules are bounded by feature, deployment files are
unambiguous, documentation exists, and local build/lint/typecheck/tests are
green. The workflow becomes active when the workspace is connected to GitHub.

## Phase 1 — Complete the core recovery lifecycle

**Estimate:** 4–6 focused engineering days after Phase 0.

1. Add report owner controls: list my reports, edit, resolve, delete and
   scheduled 30-day archive.
2. Add landmark configuration and a campus-landmark selector; keep optional
   manual location and no continuous tracking.
3. Tighten media lifecycle behavior and add browser-level upload tests for lost
   and found reports.
4. Expand API integration tests for report management, ownership boundaries,
   archive behavior and match/notification lifecycle.
5. Add a deterministic matching test set and measure precision@3 with and
   without optional visual embeddings.

**Done when:** a verified student can report with photos, receive a match,
claim, be reviewed, complete a dual-confirmed handover, manage the report to
closure, and every privacy/ownership boundary is covered by integration tests.

## Phase 2 — Identity and student verification

**Estimate:** 3–5 focused engineering days after the University confirms domains.

1. Centralize exact domain and matric rules in `server/src/config/identity.ts`.
2. Implement regular versus DLC student type, verified/locked matric lifecycle,
   and administrative matric review.
3. Verify school-email registration and account recovery on staging.
4. Add admin email allowlist, privacy notice/consent and account security flows.

## Later phases

- **Phase 3:** point ledger, anti-abuse controls and avatar catalogue.
- **Phase 4:** profile, settings, data export/deletion and privacy controls.
- **Phase 5:** registry QR stickers, saved alerts, ID-card flow and analytics.
- **Phase 6:** forum expansion and games only after earlier acceptance criteria
  and moderation tests are complete.

## Verification baseline

The client split passed local lint, type checking and the production build.
All 27 tests passed with the opt-in API integration suite enabled against a
disposable MongoDB database. A separate local smoke test completed registration,
email verification and password login. Production service checks still need
Atlas, object storage and SMTP configuration.
