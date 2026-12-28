# CampusFind API reference

The API prefix is `/api`. Responses use `{ data }` for success and
`{ error: { code, message, requestId } }` for failure. All write endpoints
accept JSON unless stated otherwise.

Authenticated session payloads include `studentType` (`regular` or `dlc`) and
`matricVerified`. They are account-only values and never appear in public report
or forum responses.

## Public endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/health` | Process liveness check. |
| GET | `/ready` | Database readiness check. |
| GET | `/reports` | Paginated public report feed. |
| GET | `/landmarks?q=&handover=true` | University of Ibadan directory with aliases. The handover filter is optional. |
| GET | `/reports/:reportId` | A public report in the UI workspace. |
| GET | `/uploads/public?key=` | Short-lived redirect for a published report image. |
| POST | `/auth/register` | Begin verified school-email registration. |
| POST | `/auth/verify-email` | Verify a six-digit email code and create a session. |
| POST | `/auth/login` | Password sign-in for an existing verified account. |
| POST | `/auth/password-reset/request` | Request a reset code without account enumeration. |
| POST | `/auth/password-reset/confirm` | Change a password and revoke existing sessions. |

## Signed-in student endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/auth/me/activity` | Count the caller's reports, submitted claims and completed returns. |
| GET | `/reports/:reportId/manage` | Open the caller’s report for editing with its revision and retained photos. |
| GET | `/cases/mine?page=1` | Show participant-only recovery stages and next actions. |
| GET | `/cases/attention` | Indicate whether a case needs attention. Add `detail=true` to include the caller’s highest-priority action. |
| GET/PATCH | `/profiles/me` | Read or update profile fields, visibility and appearance. Multipart `photo` and `banner` accept JPG, PNG, or WebP files up to 4 MB each. Use `photoAction` or `bannerAction` with `remove` to clear the corresponding image. |
| GET | `/profiles?q=&scope=campus&page=1` | Find shared profiles in the caller’s campus by name, course, or career interests. Use `scope=following` to list people the caller follows. |
| GET | `/profiles/:id` | Read an opted-in profile as a verified campus member. The response includes the caller’s own follow state. |
| GET | `/profiles/me/banner`, `/profiles/:id/banner` | Read your own cover photo or a cover shared with verified members of your campus. |
| PUT/DELETE | `/profiles/:id/follow` | Follow a shared campus profile or remove your follow. Repeating the same action is safe. |
| GET | `/forum/threads?page=1&limit=12` | Get the caller's campus-wide discussion feed, ordered by recent activity. |
| GET/POST | `/forum/topics/:slug/threads` | List discussions in a topic or post a new one. |
| GET/POST | `/statuses` | List active campus updates or post a 24-hour status with text, a photo, or a study group invitation. Use `scope=following` to filter by followed profiles and send a unique `submissionId` for safe posting retries. |
| GET/DELETE | `/statuses/:id` | Read an active status or remove your own. Only the author sees the names of members who reacted. |
| GET | `/statuses/:id/photo` | Open an active status photo as a verified member of its campus. |
| PUT | `/statuses/:id/reaction` | Send `wave`, `heart`, or `clap` in `reaction`. Send `null` to remove yours. |
| POST | `/statuses/:id/flags` | Report a campus status to the community moderation queue. |
| GET/POST | `/study-groups` | List upcoming campus invitations or create one. `mine=true` lists the caller’s memberships. |
| GET/PATCH | `/study-groups/:id` | View an invitation. A host can edit or cancel it using its current revision. |
| PUT | `/study-groups/:id/membership` | Join or leave with `joined: true` or `joined: false`. Joining checks available capacity atomically. |
| GET/PATCH | `/study-tracker`, `/study-tracker/goal` | Read private study totals and history or set the caller’s daily reading target. |
| POST/DELETE | `/study-tracker/sessions`, `/study-tracker/sessions/:id` | Log or remove one private study session. Supply a unique `submissionId` for safe logging retries. |
| GET/POST/DELETE | `/account-deletions/me` | Check, request or cancel the caller's account deletion. |
| GET/PATCH | `/account-deletions`, `/account-deletions/:id` | Administrators can list and decide pending requests. Approval removes the account's sign-in and profile data and retains linked report and recovery history. |
| GET/PATCH | `/notifications/preferences` | Read or update the categories delivered to the caller’s devices. |
| POST/DELETE | `/notifications/push-subscriptions` | Register a browser subscription or disable delivery for the current session. |
| PATCH | `/auth/me` | Accepts `fullName` for the signed-in account. Returns the saved name. |
| POST | `/auth/password/change` | Accepts `currentPassword` and `newPassword`. Returns `204` after revoking the account's sessions. |
| GET/POST | `/reports` | Browse reports or create a lost/found report. |
| PATCH | `/reports/:reportId` | Edit a report before an active claim. Send its current revision to detect stale edits. |
| DELETE | `/reports/:reportId` | Move an eligible report to Trash and retain its photos. |
| GET | `/reports/mine?trash=true` | List the caller's deleted reports. |
| POST | `/reports/:reportId/restore` | Restore an owned report. Previously active reports reopen for matching. Previously archived reports stay archived. |
| DELETE | `/reports/:reportId/permanent` | Permanently remove an owned report already in Trash and release its unshared photos. |
| POST | `/reports/:reportId/rematch` | Requeue matching for an owned report. |
| POST | `/uploads` | Normalize and store report or status photos, or claim evidence. |
| POST | `/uploads/release` | Delete an unattached upload owned by the caller. |
| GET | `/matches/my` | View matches involving the caller's reports. |
| GET | `/matches/:matchId` | View one participant-authorized match. |
| POST | `/matches/compare` | Select an owned lost report and an available found report as a claim pair. Send `lostId` and `foundId`. |
| POST | `/claims` | Submit or resubmit private ownership evidence. |
| GET | `/claims/my` | View the caller's claim history. |
| GET | `/claims/match/:matchId` | View the caller's claim for a match. |
| GET/POST | `/chats/:matchId/messages` | Read or send private owner-finder messages. |
| GET/PATCH | `/handovers/my` and `/:id/confirm` | View and dual-confirm an approved handover. |
| GET/PATCH | `/notifications` | Read and mark in-app notifications. |
| GET/POST | `/forum/*` | Use moderated campus discussion topics. |

## Staff and administrator endpoints

`security` and `admin` users can review claims. Administrator-only endpoints
also cover audit history and forum moderation.

| Method | Route | Role |
| --- | --- | --- |
| GET/PATCH | `/admin/claims` and `/admin/claims/:claimId` | Security or administrator |
| GET | `/admin/claims/:claimId/evidence/:index` | Security or administrator |
| GET | `/admin/audit` | Administrator |
| GET/PATCH | `/admin/forum-flags` and `/:flagId` | Administrator |

## Privacy contract

Public report payloads exclude reporter identity, email, matric number, private
details, raw upload keys, matching embeddings and image-analysis metadata.
Private claim evidence is accessible only to authorised reviewers through a
short-lived download URL. Match chat is limited to the lost-report owner and
found-report finder.

## Recovery workflow additions

- `GET /api/reports` accepts `q`, `landmark`, `status`, `from` and `until` together. Dates are inclusive UTC calendar days on the report event. Pins use approximate public coordinates. Unpinned reports remain in the result list.
- `POST /api/reports` accepts a stable 32-character hexadecimal `submissionId` scoped to the authenticated reporter and institution. The first submission returns 201, and a retry returns the saved report with 200.
- `POST /api/claims` accepts an optional `privateMark` with the private ownership statement. Authorised reviewers receive the versioned preliminary assessment and competing claims via `GET /api/admin/claims`. Final approval still requires a reviewer, reason, handover point and future time.
- `GET /api/report-moderation?queue=flagged|appealed|reviewed|overdue|delivery&page=1` is an administrator queue. `POST /api/report-moderation/:id` takes an action and reason. Members can flag a report, the reporter can appeal a rejection, and administrators can reject, dismiss or restore. `GET /api/reports/mine` includes the reporter's review outcome. Staff-only history includes the actor, reason, time and both report states.
- `GET /api/chats/:matchId/events` sends authenticated server-sent refresh events. Read messages with the last seen `after` timestamp and `afterId` to disambiguate equal timestamps. Reuse the same `clientMessageId` when retrying a send. Only the two participants can message from a system match alert or an active claim. A manually selected comparison alone does not enable chat. Closing the case or completing pickup ends chat access.
- Staff membership is independent of the security and administrator roles. Each deployment binds its database to its campus before starting matching or push workers. The example environment lists campus identity, retention and calibration settings.
## Recovery tools

The API gates private belongings and recovery tags with server configuration. Verified students can reach their own registry. A report can refer to a belonging only when its reporter owns that record. A public report contains no registry reference or private attachment.

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| GET, POST | `/api/belongings` | Verified owner | List private records and report history, or register an item. |
| PUT, DELETE | `/api/belongings/:id` | Verified owner | Edit or remove a belonging. |
| POST | `/api/belongings/:id/recovered` | Verified owner | Record a personal recovery. |
| GET | `/api/belongings/:id/file?kind=photo` | Verified owner | Receive a short-lived signed attachment URL. Use `kind=proof` for ownership evidence. |
| POST, DELETE | `/api/belongings/:id/tag` | Verified owner | Create, replace or deactivate a tag. |
| GET | `/api/recovery-tags/:tag` | Public | Check an active tag without revealing its owner or item. |
| POST | `/api/recovery-tags/:tag/notify` | Public | Record one in-app owner notice per tag per UTC day. |
| GET | `/api/landmarks/stations/:id` | Public | Resolve an approved reporting station to its landmark. |
| POST | `/api/auth/logout-all` | Signed in | Revoke all sessions and their push registrations. |

Health and readiness endpoints return only service status. The API returns a no-store response for private data and supplies a request ID for diagnostics. The browser can retry a safe read after reconnecting.
