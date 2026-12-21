# CampusFind architecture

```mermaid
flowchart LR
  Browser[Next.js PWA client] -->|Same-origin /api| Web[Next.js]
  Web -->|API and health rewrites| API[Express API]
  API --> Mongo[(MongoDB Atlas)]
  API --> Storage[(Private Supabase Storage)]
  API --> Sessions[Session and role guard]
  API --> Queue[Matching job queue]
  Queue --> Mongo
  Queue -. optional public text embeddings .-> Embeddings[Text embedding provider]
  Queue -. opted-in media only .-> Image[Optional image embedding provider]
  API --> Notifications[In-app notifications]
  Browser -->|Optional sign-in| Apple[Apple]
  Apple -->|Authorization callback| API
```

## API request flow

CampusFind follows the separation of concerns in the [Natours backend example](https://github.com/jonasschmedtmann/complete-node-bootcamp/tree/master/4-natours/after-section-14). Next.js remains the presentation layer. The Express API keeps its TypeScript modules, cookie sessions, Zod validation and campus-specific recovery rules.

1. `server/src/index.ts` starts the HTTP listener, connects to Atlas, checks campus binding and migrations, and manages worker startup and shutdown.
2. `app.ts` composes `middleware/http.ts`, service readiness checks, body parsers, `routes/index.ts` and error handling. Resource routers map methods and paths to named controllers. Authentication limits run before parsing. JSON under `/api/auth` is capped at 32 KiB. Other API JSON retains its 2 MiB limit. Multipart data has separate limits on upload routes.
3. Controllers parse input with Zod and coordinate the response. Shared account and report contracts live in `validation/`. The OAuth controller owns provider callbacks and state. Services handle media, storage, matching and recovery. Mongoose models define stored data and indexes. Presenters shape the data that may leave the API.
4. The shared async handler forwards failures to `middleware/error-handler.ts`. Known errors use a stable status and code. Unexpected failures have a public request ID and sanitised server diagnostics.

### Boundaries to preserve

- Keep the [Natours application and route split](https://github.com/jonasschmedtmann/complete-node-bootcamp/blob/master/4-natours/after-section-14/app.js) and use [Express 5 error handling](https://expressjs.com/en/guide/error-handling.html) with CampusFind's existing typed errors. Use resource-specific access rules. Generic updates cannot safely cover claim ownership, pickup checks or staff grants.
- Web callers use `lib/api.ts`. Its transport in `lib/api-transport.ts` owns timeouts, safe read recovery, cookies and a shared refresh operation. A new sign-in or logout invalidates pending calls in this tab. A write interrupted by a session refresh requires a fresh user action.
- Scope database access to the authenticated campus. Public reports use both a database projection and an explicit response allowlist. Keep private evidence, storage keys, internal feedback and precise coordinates out of that representation. Upload validation checks every new key before storage access.
- Match aggregation projects fields explicitly because aggregation does not apply Mongoose schema exclusions. Both reports must belong to the campus and remain visible for the pair to be counted. Participants receive the same location precision as the public report. A member without reports does not need a match aggregation.
- Editing a report clears stale derived features in the same conditional database update as the edit. Revoking consent clears photo features, embeddings, analyses and model identifiers without fetching vectors. Preserve edit revision and active claim safeguards.
- SIGINT and SIGTERM start one shutdown. HTTP requests and in-flight jobs drain concurrently before Atlas disconnects. A 25-second deadline bounds shutdown. A timeout or failed stop returns a nonzero exit code.

### Database ownership and recovery

`config/database.ts` owns the Atlas connection pool. The Express entry point and migration CLI call `services/database-state.ts` to check the workspace and apply pending versions through the existing renewable lease. HTTP controllers never create a campus during a read. The database check, report archive and upload cleanup commands cannot initialize a new workspace.

```mermaid
erDiagram
  UNIVERSITY ||--o{ USER : registers
  UNIVERSITY ||--o{ REPORT : scopes
  USER ||--o{ REPORT : submits
  USER ||--o{ USER_SESSION : owns
  USER ||--o{ BELONGING : owns
  REPORT ||--o{ MATCH : lostReport
  REPORT ||--o{ MATCH : foundReport
  MATCH ||--o{ CLAIM : receives
  USER ||--o{ CLAIM : submits
  CLAIM ||--o| HANDOVER : schedules
  REPORT ||--o| HANDOVER : foundReport
```

The workspace binding is a singleton keyed by `workspace`. University short name and email domain are unique. Recovery references keep the existing ObjectIds. Unique indexes prevent duplicate lost/found pairs, duplicate claims by the same person on a match, and overlapping handovers on a found report. Services check campus scope and permissions before following references. Claim evidence stays private.

`/health` checks process liveness. Once startup finishes, `/ready` and API requests share a read-only check of the active university, binding and migration ledger. A successful result is cached for 30 seconds and an unsuccessful one for two seconds. These checks run on demand. Full index verification is an operator command.

### Media lifecycle

Upload requests pass through authentication and size limits. The media service checks file contents, normalises photos and stores bytes in the existing private Supabase bucket. Atlas holds report and attachment references. Public photo requests check report visibility before issuing a signed URL. Evidence always requires an authorised workflow. Removing a report or hiding a status stops new links. Previously issued links may work until expiry, up to five minutes for report images and one minute for status photos, unless the object is removed earlier.

## Trust boundaries

- Database credentials, storage credentials and AI-provider keys stay on the API.
  Authorised claim reviewers can request a short-lived evidence URL.
- Express verifies school email and issues the CampusFind session that carries workspace role and ownership. Apple sign-in is optional.
- MongoDB holds users, reports, matches, claims, handovers, forum content and
  audit events. Mongoose schema selection keeps private fields out of ordinary
  responses.
- Object storage is private. The API validates, normalizes and stores uploads;
  published report images and reviewer evidence use short-lived links.
- Matching jobs process only opposite report types in the configured UI
  workspace. A score suggests a case; staff still decide ownership.

## Deployment and readiness

The browser can call the Express service directly or use optional Next.js external rewrites to the same fixed upstream. The API retains its own authentication, role enforcement, cookie controls and cache policy in both modes. The service worker caches the static offline landing page.

A shared browser readiness state checks `/ready` on startup and coordinates reconnects. A failed safe read can wait for an availability check and retry once. A discarded view cancels its request. Submissions retain their existing application-level IDs and require user action after an uncertain outcome. Cookies authenticate the current account. Local storage holds only the account ID used to restore the theme and request the session.

Express reports ready after MongoDB connects, the campus binding is verified, and pending schema versions complete. MongoDB stores the migration ledger and a renewable lease. Health endpoints disclose service state and availability.

## Private belongings

A verified student can keep an inventory when the API feature is enabled. Each belonging is scoped to the campus and its owner. Attachments stay in private storage and use temporary download URLs. A lost report can link back to an owned belonging. The public report payload omits that relationship, serial numbers, private identifying notes and stored attachments.

An enabled recovery tag uses an opaque, revocable value. The finder URL keeps the value in its fragment. The finder page checks it through the API and can create one notice per tag per day. The response contains no account or belonging details.

## Recovery lifecycle

```mermaid
sequenceDiagram
  participant R as Reporter
  participant A as API
  participant M as Matching worker
  participant F as Finder
  participant S as Security staff
  R->>A: Create lost/found report with optional photos
  A->>M: Queue matching job
  M->>A: Persist suggested match and notifications
  R->>A: Submit private ownership claim
  S->>A: Review claim and schedule handover
  A->>R: Handover notification
  A->>F: Handover notification
  R->>A: Confirm receipt
  F->>A: Confirm transfer
  A->>A: Mark reports returned and record audit event
```
