# CampusFind architecture

```mermaid
flowchart LR
  Browser[Next.js PWA client] -->|HTTPS, secure cookies| API[Express API]
  API --> Mongo[(MongoDB)]
  API --> Storage[(Private S3-compatible storage)]
  API --> Sessions[Session and role guard]
  API --> Queue[Matching job queue]
  Queue --> Mongo
  Queue -. optional public text embeddings .-> Embeddings[Text embedding provider]
  Queue -. opted-in media only .-> Image[Optional image embedding provider]
  API --> Notifications[In-app notifications]
  Browser -->|Optional sign-in| Apple[Apple]
  Apple -->|Authorization callback| API
```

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
