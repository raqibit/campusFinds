# CampusFind

CampusFind is a mobile-first lost-and-found and student-community app for the University of Ibadan. A student reports a lost or found item, the matching service ranks opposite reports, the owner receives an alert, and an authorised reviewer verifies private ownership evidence before a safe handover. Each deployment serves one campus.

The repository contains both parts of the MERN TypeScript application:

- `app/`, `components/`, `lib/`: Next.js and React TypeScript client, deployable as a responsive web app.
- `server/`: Node.js, Express and Mongoose TypeScript API for MongoDB.

When `NEXT_PUBLIC_API_BASE_URL` is absent, the client runs in a fully interactive demonstration mode. When the variable is set, users can sign in from Profile and new reports are written through the Express API.

## MVP capabilities

- Report lost and found items with category, date, landmark, description and image input.
- Browse equal-size report cards. Category illustrations identify reports with no uploaded photo.
- Join the campus forum through the default Fun & Interests and Studies & Study Groups topics.
- Share Campus Status updates in Community for 24 hours. Verified campus members can react and open campus profiles their classmates have chosen to share.
- Use People in Community to find shared profiles by name, course, or career interests. Follow classmates to see their updates in Campus Status’s Following feed.
- Join campus study groups, share invitations in Campus Status, and track private reading, revision and assignment time from Profile.
- Queue match work in the API background worker so report creation stays fast.
- Compare report descriptions using local word similarity or optional same-model text embeddings.
- Compare consented actual photos on the API host using perceptual fingerprints and other report clues. Optional model services add image and text embeddings.
- Save a keyword, category or landmark from Browse to prioritize relevant new reports in Alerts.
- Security staff can log a found item under **Pickup desks** and approve its claim for desk collection. The owner generates a single-use, 10-minute code from the pickup alert or Activity. Staff verify it in the same console and confirm collection.
- Log timed sessions in **Study Tracker** and download calendar events for joined study groups.
- Explain each match through visual, text, attribute, location and date factors.
- Notify both the lost-item owner and the finder when a possible match crosses the notification threshold.
- Select an active lost report to start a claim from a found item, then submit private ownership details for campus staff review.
- Give only the lost-report owner and found-report finder a private match chat; message alerts appear in the notification feed.
- Provide topic discussions and replies for student conversation, with contact-detail blocking and administrator moderation.
- Let authorised security staff review ownership claims and schedule handovers; reserve audit access and forum moderation for administrators.
- Keep found-item verification details and claim evidence private from public reports and visible only to security staff and administrators.
- Create a controlled handover record, notify the owner and finder, and close the case only after both confirm the return.
- Verify campus email addresses, rotate short-lived session-backed access tokens, and offer Apple sign-in for verified campus accounts when configured.
- Store up to three report photos and claim evidence in private S3-compatible object storage. Images are normalized to remove camera metadata, abandoned uploads can be released, published report media is delivered through a short-lived signed redirect, and reviewer evidence is delivered as short-lived download links.
- Keep registration student-only. Security and administrator roles are granted by a trusted operator; claim review is available to security staff and administrators, while audits and forum moderation remain administrator-only.
- The default Ibadan workspace accepts exact `ui.edu.ng` and `dlc.ui.edu.ng` student domains. DLC matric numbers come from the verified email. Other deployments set their institution and email domain at build and API startup. Approved staff email addresses grant ordinary member access.
- [Recovery pilot plan](docs/PLAN.md) covers report drafts and safe retries, map filters, private claim checks, moderation, case chat, matching evaluation and the per-campus deployment model. [API reference](docs/API.md) lists the endpoints and access rules.
- The [supervised pilot guide](docs/PILOT.md) includes participant prompts, the facilitator scorecard and commands for measuring confirmed returns.

## Architecture

```mermaid
flowchart LR
  A[React TypeScript client] -->|HTTPS / secure session| B[Express TypeScript API]
  B --> C[(MongoDB)]
  B --> D[Matching queue and worker]
  D --> C
  D -. optional text embeddings .-> E[Embedding provider]
  D -. optional image vectors .-> F[Image embedding provider]
  B --> G[(Private S3-compatible storage)]
  B --> H[Notifications and case chat]
```

The deployed client and the Node API are deliberately separated. The client can be hosted on a static/edge platform, while the Express service runs on a Node host such as Render or Railway and connects to MongoDB Atlas and an S3-compatible object store. Keep the client and API on the same site where possible; cross-site cookie deployments need HTTPS and `AUTH_COOKIE_SAME_SITE=none`.

## Security and production operations

- Production startup requires HTTPS client origins and API URLs plus SMTP delivery. Keep `JWT_SECRET`, SMTP credentials, S3 credentials, Apple credentials and AI provider keys on the API host only.
- Deploy MongoDB with authentication, network restrictions and automated encrypted backups or point-in-time recovery. Back up the S3-compatible media bucket separately and enable the provider's versioning and retention controls.
- Run `npm run db:migrate` with a deployment database identity before starting a release. Production disables automatic index creation; this command adds declared indexes without dropping existing ones. A unique-index build can fail if legacy duplicate records exist, so inspect and resolve those records before retrying.
- `/health` reports process liveness. `/ready` returns `503` when MongoDB is disconnected and should be used for readiness checks.
- `TRUST_PROXY_HOPS` defaults to `0`. Set it only to the exact number of trusted reverse-proxy hops in front of Express; this controls client IPs used by rate limits. The current rate-limit store is process-local, so multi-replica deployments need a shared rate-limit store before scaling the API horizontally.
- Assign `security` and `admin` roles through a trusted database operator workflow. Public registration always creates a student account; no HTTP route accepts a requested role. Security staff can review claims and evidence. Only administrators can read audit records and moderate the forum.
- Keep the media bucket private. The API needs object read, metadata, write, list and delete permissions. Uploads are accepted through the API only after type validation and image normalization; failed uploads can be released with `POST /api/uploads/release`.
- Schedule `npm run storage:cleanup` daily. It removes unreferenced objects older than 48 hours from `report-media/`, `claim-evidence/`, and `status-media/`. The command needs `ListBucket` and `DeleteObject` permissions.
- Schedule `npm run reports:archive` daily. It archives open or matched reports whose reported date is older than 30 days; reports in an active claim or completed handover workflow are preserved.
- Access tokens are tied to a server-side session record. Logout, password reset, suspension and role changes take effect on the next API request. Cookie-based mutations require an allowed origin and the CampusFind request marker.
- Review decisions use conditional updates to prevent concurrent approval, and compensate related writes if notification/audit creation fails. MongoDB does not provide a transaction across a standalone server; use a replica-set deployment for production and monitor correlated `X-Request-Id` errors for workflow recovery.

## Deployment

Deploy the repository root as a Next.js project. Vercel should use the default commands:

```text
Install command: npm install
Build command: npm run build
Output directory: leave blank (Next.js default)
Node.js version: 22.x
```

Set `NEXT_PUBLIC_API_BASE_URL` only after the Express API is deployed. Without it, the interface intentionally runs in interactive demonstration mode. The Express server is a separate MERN service and is not started by the frontend Vercel deployment.

## Matching model

For opposite report types in the single configured campus and within 90 days:

```text
M = 0.35I + 0.25T + 0.20A + 0.10L + 0.10D
```

- `I`: cosine similarity between compatible image vectors or same-model visual-description embeddings; otherwise neutral.
- `T`: cosine similarity between same-model OpenAI text embeddings, or token similarity when embeddings are unavailable.
- `A`: agreement across category, colour, brand and model.
- `L`: landmark-token similarity or geographic distance when coordinates exist.
- `D`: closeness of the reported dates.

Candidates score from 0 to 100. A score of 60 creates a suggestion, and 75 sends in-app alerts to both report owners. Campus staff review ownership claims. Photo comparison is opt-in.

## Local setup

Run `npm run dev` to start the local API and web app together. The launcher uses MongoDB at `127.0.0.1:27017/campusfind` by default, waits for API readiness, and accepts a shell-supplied `MONGODB_URI` for a different database. Use `npm run dev:web` when a separately managed API is already available.

Requirements: Node.js 22+, npm and MongoDB. Docker Compose provides MongoDB and MinIO together. For a local MongoDB setup without MinIO, set `UPLOAD_STORAGE=local-mongo` in the API's `.env.local` and restart the API. This stores private uploads in the campus database and serves time-limited download links. S3 is the default and is required in production. Keep each environment on its selected backend or migrate its existing objects before switching.

```bash
npm install
cp .env.example .env
docker compose up -d
npm run server:seed
```

Start the API:

```bash
npm run server:dev
```

In a second terminal, expose the API URL to the client and start the interface:

```bash
NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api npm run dev
```

Before running the seed command, set `NODE_ENV=development`, `JWT_SECRET` to a private value of at least 32 characters, and `SEED_ADMIN_PASSWORD` to a private value of at least 12 characters in your local `.env` file. The seed command refuses to run unless `NODE_ENV` is explicitly `development` or `test`; it is never a production bootstrap mechanism. Docker starts MongoDB and MinIO; the API creates the local object bucket on first use. The seed creates the University of Ibadan workspace and a local administrator using the password supplied at runtime.

To populate Recently found and the browse filters in the local University of Ibadan workspace, run `npm run server:seed:reports` with `NODE_ENV=development` and `MONGODB_URI=mongodb://127.0.0.1:27017/campusfind`. This adds four lost and four found examples. Each is labelled as a sample and excluded from matching and pilot totals. Rerunning the command preserves existing samples.

For local email testing, start Mailpit with `docker compose up -d mailpit`. Set `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_SECURE=false`, and `EMAIL_FROM=no-reply@campusfind.test` in your local API environment. Leave the SMTP credentials blank and restart the API. The sign-in forms link to the [local mail inbox](http://127.0.0.1:8025/). Verification and reset messages are captured there. When SMTP is unconfigured, the development API prints verification codes to its console.

For live verification and password resets, verify a sender domain with your email provider and add the provider's DNS records. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM` as API host secrets or environment settings. For port 587, set `SMTP_SECURE=false` to use STARTTLS. For port 465, set it to `true` for TLS from the first connection. Use the provider's SMTP credentials and a sender address on the verified domain.

After building the API with `npm run server:build`, run `npm run check:infrastructure -- --smtp` from the API host to check the SMTP connection and authentication without sending mail. Run `npm run check:infrastructure -- --database` to ping the configured database. For Atlas, set `MONGODB_URI` to the database user's connection string and grant access to the API host through Atlas network settings. Run the production index migration once the Atlas connection is ready.

Configure a production SMTP relay for delivery to school inboxes. Existing users can choose **Forgot password?** to set a password using their verified school email.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Browser-visible base URL ending in `/api`. |
| `NEXT_PUBLIC_SITE_URL` | Public web URL used for metadata and social preview links. |
| `MONGODB_URI` | MongoDB or MongoDB Atlas connection string. |
| `JWT_SECRET` | At least 32 characters for development/test; production startup requires at least 64. |
| `SEED_ADMIN_PASSWORD` | Private local password used only while creating the demonstration administrator. |
| `CLIENT_ORIGIN` | Comma-separated client origins accepted by CORS. |
| `TRUST_PROXY_HOPS` | Number of trusted proxies in front of the API; defaults to `0`. |
| `PORT` | Express port; defaults to `5000`. |
| `API_PUBLIC_URL` | Public API origin used for report-photo URLs and OAuth callbacks. |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | Private storage endpoint used by the API and signed URLs. |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Private media bucket and credentials. |
| `IMAGE_EMBEDDING_API_URL` / `IMAGE_EMBEDDING_API_KEY` / `IMAGE_EMBEDDING_MODEL` | Optional image-vector provider and stable model label; the API sends it a short-lived photo URL and compares vectors only when both reports use the same label. |
| `OPENAI_API_KEY` | Optional server-only key for text embeddings. |
| `OPENAI_EMBEDDING_MODEL` | Optional text embedding model. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Email verification and password-reset delivery. |
| `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Apple web sign-in credentials. |
| `AUTH_CALLBACK_URL` | Apple OAuth callback base; defaults to `API_PUBLIC_URL/api/auth/oauth`. |
| `AUTH_COOKIE_SAME_SITE` | Cookie policy; use `none` only for separate HTTPS sites. |

Never commit a populated `.env` file. `.env.example` contains names and safe local defaults only.

Production startup requires `NODE_ENV=production` with a 64-character JWT signing key, remote TLS MongoDB URI, explicitly named storage bucket, HTTPS client/API URLs, and SMTP delivery. Use AWS ambient credentials or a complete S3 access-key pair. Custom S3 endpoints must use HTTPS. Apple sign-in requires all four Apple credentials when configured. These checks validate configuration presence and transport settings. Verify the remote services during staging QA.

## API surface

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Service health check. |
| `GET` | `/ready` | Public | Database readiness check for deployment health probes. |
| `POST` | `/api/auth/register` | Public | Begin registration using a University of Ibadan email. |
| `POST` | `/api/auth/verify-email` | Public | Verify an emailed code and create a session. |
| `POST` | `/api/auth/login` | Public | Sign in with email and password. |
| `POST` | `/api/auth/password-reset/request` | Public | Send a password reset code without revealing whether an account exists. |
| `POST` | `/api/auth/password-reset/confirm` | Public | Change a password and revoke existing sessions. |
| `POST` | `/api/auth/oauth/:provider/start` | Public | Begin Apple sign-in. |
| `POST` | `/api/auth/oauth/:provider/link` | Signed in | Link an Apple identity to a campus account. |
| `POST` | `/api/uploads` | Signed in | Normalize and privately store report photos or claim evidence. |
| `POST` | `/api/uploads/release` | Signed in | Delete an unattached upload created by the signed-in user. |
| `GET` | `/api/uploads/public?key=…` | Public | Serve a currently published report photo through a short-lived signed redirect. |
| `GET` | `/api/reports` | Public | Filtered public report feed. |
| `POST` | `/api/reports` | Signed in | Create a report and queue matching. |
| `GET` | `/api/matches/my` | Signed in | View the user's match suggestions. |
| `GET/POST` | `/api/chats/:matchId/messages` | Lost-report owner and found-report finder | Read or send private match messages. |
| `GET` | `/api/forum/topics` | Signed in | List the default campus forum topics. |
| `GET/POST` | `/api/forum/topics/:slug/threads` | Signed in | Read discussions or start a topic thread. |
| `GET/POST` | `/api/forum/threads/:threadId` and `/replies` | Signed in | Read a discussion or add a reply. |
| `POST` | `/api/forum/threads/:threadId/flags` and `/api/forum/replies/:replyId/flags` | Signed in | Report community content for moderation. |
| `POST` | `/api/claims` | Lost-item owner | Submit private ownership evidence or resubmit after an evidence request. |
| `GET` | `/api/claims/my` | Signed in | Track claim decisions without exposing private evidence. |
| `GET` | `/api/claims/match/:matchId` | Signed in | Check the signed-in user's claim for a possible match. |
| `GET/PATCH` | `/api/admin/claims` | Security staff or administrator | Review paginated private claims; evidence downloads are short lived and audited. |
| `GET` | `/api/handovers/:handoverId` | Case participant | Open one handover without loading the complete handover history. |
| `GET` | `/api/notifications` | Signed in | View paginated match, claim, handover and chat alerts. |
| `PATCH` | `/api/notifications/:notificationId/read` | Signed in | Mark one notification as read. |
| `PATCH` | `/api/notifications/read-all` | Signed in | Mark all notifications as read. |
| `GET` | `/api/admin/audit` | Administrator | View university-scoped claim and handover audit events. |
| `GET/PATCH` | `/api/admin/forum-flags` | Administrator | Review reports, hide content, or lock a discussion. |
| `GET` | `/api/admin/claims` | Security staff or administrator | Review open claims and private verification details for the university. |
| `PATCH` | `/api/admin/claims/:id` | Administrator | Decide a claim and schedule handover. |
| `GET` | `/api/handovers/my` | Owner or finder | View handovers linked to the user's reports. |
| `PATCH` | `/api/handovers/:id/confirm` | Handover participant | Confirm receipt or transfer; both parties must confirm to close the case. |

All write inputs are validated with Zod. Private report details, claim evidence and proof URLs are excluded from ordinary queries at the schema level.

## Optional device alerts

Run `npm run push:keys` once, then configure `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on the Express API. Use a
public contact URI such as an institution-owned `mailto:` address for the
subject. Keep the private key on the API and retain the same key pair across
deployments. Run `npm run db:migrate` before starting the updated API in
production so the device and delivery indexes are available.

Serve the web app over HTTPS and enable device alerts from **Alert settings**.
Signing out removes the device alert registration for that session. The notification
on the lock screen is generic, and opening it takes the user to in-app Alerts.
When Web Push is unconfigured, in-app Alerts and saved preferences still work.

## Verification

```bash
npm run build
npm run test:web
npm run lint
npm run typecheck
npm run server:build
npm test
```

GitHub Actions runs the same verification sequence for pushes to `main` and pull
requests after the workspace is connected to a GitHub repository.

The default automated suite verifies local text and embedding similarity and weighted match scoring. The opt-in API integration suite covers session revocation, role checks, privacy boundaries, account preferences, claim review, notifications and two-party handover against a disposable MongoDB database.

Start the local services first:

```powershell
docker compose up -d mongo minio
```

Run the integration suite against a separate database. The test does not call OpenAI, SMTP, OAuth providers or object storage, so those services do not need production credentials:

```powershell
$env:NODE_ENV = "test"
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/campusfind_integration"
$env:JWT_SECRET = "local-integration-secret-change-me-32-characters"
$env:RUN_API_INTEGRATION_TESTS = "1"
npm run server:test:integration
```

The test drops only the database named in `MONGODB_URI` and closes its temporary HTTP server when it finishes. Use a disposable database name and do not point it at a shared or production MongoDB instance. External AI calls are disabled in test mode.

For a local object-storage smoke test, start the API with an isolated MinIO
bucket and disposable accounts. Set `CAMPUSFIND_API_URL` to the API URL ending
in `/api` and set `CAMPUSFIND_CLAIMANT_TOKEN`, `CAMPUSFIND_ADMIN_TOKEN`
and `CAMPUSFIND_MATCH_ID` to the test-account bearer tokens and an unclaimed
match owned by the claimant. Run `node scripts/minio-storage-smoke-test.mjs`.
The script creates a test claim and checks that its evidence downloads only
through an authorised review link.

For a complete local smoke test, run the API and web client in separate terminals after the integration suite:

```powershell
$env:CLIENT_ORIGIN = "http://localhost:3000"
npm run server:dev
```

```powershell
$env:NEXT_PUBLIC_API_BASE_URL = "http://localhost:5000/api"
npm run dev
```

Then verify school-email registration, email verification, password recovery, profile editing and visibility, report-photo upload, case alerts, forum discussions and moderation, claim evidence, owner-finder chat, administrator review, and two-party handover confirmation in the browser. When testing Apple sign-in, use HTTPS-compatible deployment URLs and real provider credentials. The local email fallback prints verification codes in the API console.

## Deliberate MVP limits

- Responsive web/PWA delivery comes before native Android or iOS binaries.
- OpenAI embeddings and opt-in visual descriptions need an API key; true image-image vector matching still needs a compatible image embedding provider.
- Location is a selected campus landmark or optional point, not continuous GPS tracking.
- Ownership release always requires a person; there is no automatic approval.
- Private match chat is limited to the two report participants and blocks email addresses and phone numbers. Forum posts and replies are visible to signed-in campus members and can be reported to an administrator.
- Administrative claim decisions and handover confirmations are recorded in a university-scoped audit log.
- Notifications and audit records are paginated; clients should request only the page size they need.
- This deployment is University of Ibadan-only. Multi-university registration, administration, and cross-campus discovery are out of scope.

This keeps the final-year project achievable while still demonstrating interface design, full-stack TypeScript, database modelling, authentication, ranked matching, privacy controls and an auditable administrative workflow.

### Campus notices and local matching

Publishing a lost or found report queues one **Lost on campus** or **Found on campus** inbox notice for each verified, unsuspended member of the university who already had an account when it was published. Campus push alerts are opt-in. **Alert settings** also offers an in-app chime for new recovery alerts or for recovery alerts and campus reports. Shared URLs use `/?report=<id>` for reports and `/?profile=<id>` for profiles their owners have shared with campus.

The API worker compares private fingerprints for consented actual photos alongside public text, item attributes, location and date clues. `npm run matching:reindex` queues active reports for a refresh. Start the optional CPU model service with `docker compose --profile ai up -d --build local-ai`. The first startup downloads CLIP ViT-B/32 and MiniLM-L6-v2 into the model volume. Set `LOCAL_AI_URL=http://127.0.0.1:8081` in the API environment and restart the API. Set `LOCAL_AI_MODE=shadow` to retain baseline alerts while saving the local model’s top three comparisons on each matching job. Each model revision is pinned in `worker/embeddings.py`.

Run `npm run matching:evaluate -- --local` against the bundled labelled descriptions once the model service is ready. To evaluate real photos, pass a labelled fixture path with `actualPhotos` arrays of relative paths and `evaluationConsent: true` on each report whose photos were approved for evaluation. The same fixture evaluates fingerprint matching with `npm run matching:evaluate -- path/to/fixture.json`. Include different views of the same item, lookalikes, a reused picture and text-only reports. The evaluator reports top-three recall, precision and false alerts per report for each split. **Match quality** in the admin console shows campus totals for confirmed returns and optional dismissal reasons, along with scores for comparisons where both reports consented to photo matching. Set `LOCAL_AI_MODE=live` only after evaluating the thresholds on the target hardware. When inference is unavailable the worker continues matching with the existing signals and retries enrichment.
