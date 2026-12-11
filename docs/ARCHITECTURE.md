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

- Browser clients never receive database credentials, private storage keys,
  AI-provider keys or claim evidence URLs.
- Express verifies school email and issues the CampusFind session that carries workspace role and ownership. Apple sign-in is optional.
- MongoDB holds users, reports, matches, claims, handovers, forum content and
  audit events. Mongoose schema selection keeps private fields out of ordinary
  responses.
- Object storage is private. The API validates, normalizes and stores uploads;
  published report images and reviewer evidence use short-lived links.
- Matching jobs process only opposite report types in the configured UI
  workspace. A score suggests a case; staff still decide ownership.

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
