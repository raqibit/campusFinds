# CampusFind operations

## Service checks

Use `/health` for process liveness and `/ready` for readiness. Readiness includes database connection and startup work. A browser tab shares a bounded readiness probe and resumes safe reads. The API serves no-store responses. Record a request ID, feature, time and status when reporting a problem. Keep cookies, evidence, student identifiers and credentials out of issue descriptions.

### Delivery and match quality

Owners and administrators can open **Admin → Recovery overview** and select a period. Use **Refresh metrics** after a test in an isolated environment. This view uses the existing administrator-only `/api/admin/match-quality` route. No new keys, worker or deployment settings are required.

- `deliverymetrics` starts with the first observed event. Atomic updates maintain one document per campus and UTC day using MongoDB’s built-in `_id` index. Each row contains the first event timestamp and counters only. Reads cover today and the preceding calendar days in the selected period. No backfill or collection reset is needed. Older application versions ignore the collection on rollback.
- Upload counts include authenticated media requests that passed rate limiting, including rejected files and aborted requests. A spike warrants checking file validation, API request IDs and the storage provider. Requests lost before reaching the server cannot be counted.
- Email counts cover verification, reset and invitation send attempts. Relay acceptance indicates an SMTP handoff. Check the provider’s transactional logs for bounces and final delivery. Local console codes and connectivity checks are excluded. Investigate `email_delivery_failed` events by failure code without recording addresses or credentials.
- Measurements are best effort. A database outage may leave gaps. Look for `delivery_metric_unavailable` in API logs. The application never resends an email or an upload because a metrics write failed.
- The reviewed match percentage divides confirmed returns by confirmed returns plus explicit owner mismatches in the rolling period. It omits samples, ambiguous dismissals and unknown outcomes. Selection bias prevents treating it as overall model accuracy. The separate recovery cohort measures unique eligible lost reports with a confirmed return during follow-up. Compare the two metrics before adjusting scoring.

### When reports do not load

Check the URL used by the deployed browser first. A direct API build calls the Express origin's `/ready`. A same-origin build calls the website's `/ready`. Check the configured rewrite target and compare both responses. A failing check on another hosting provider does not establish which backend the browser uses.

| Observed response | Action |
| --- | --- |
| 200, service `campusfind-api`, status `ready` | Inspect the reports request and its filters. An empty successful response is different from a failed request. |
| 503, reason `starting` | Check startup and pending migration logs. Only this response confirms API startup. |
| 503, reason `database` | Check Atlas availability, application access and network access for the API service. |
| 401 or 403 | Verify preview access and the proxy. Do not clear student sessions or weaken API authentication. |
| 404 or 405, or unrelated JSON at a successful URL | Check the API origin, the root-level readiness route and Vercel rewrites. |
| Gateway error, HTML or timeout | Check connectivity and hosting logs. [Render Free](https://render.com/docs/free) can sleep after 15 minutes of inactivity. A timeout alone does not establish that it is waking. |

The initial check stays quiet on fast connections. After 1.2 seconds the interface reports a connection attempt. Temporary failures use the shared bounded retry window. A tab returning to the foreground after an outage can try again after a short cooldown. Access and configuration errors require a deliberate retry. No background keepalive runs. Never retry an unconfirmed submission without checking whether it already succeeded.

After `npm run server:build`, the operator can check the configured service without sending mail.

```sh
npm run check:infrastructure -- --database
npm run check:infrastructure -- --reports
npm run check:infrastructure -- --smtp
npm run db:migrate -- --check
```

Check Brevo's SMTP authentication, sender verification, domain approval and delivery logs. With Render Free, keep port 2525 and STARTTLS. Authentication codes take priority over optional mail. A successful SMTP verification confirms the connection, TLS and login. Verify delivery to a controlled inbox separately. [Render Free restrictions](https://render.com/docs/free)

## After an Atlas reset

1. Pause cleanup and archiving. Keep the private bucket intact. If user records should still exist, restore the original database and ObjectIds from a verified backup before resuming service. Migrations cannot recover removed records.
2. Confirm the intended Atlas cluster, database name and bucket in the API host's settings. Do not copy production credentials into the development checkout. An Atlas project visible to one operator can differ from the project used by Render.
3. Run `npm run db:migrate -- --check` on a configured API host. It is read-only. An empty database has pending versions. An existing ledger with a missing campus, or surviving references with no university, needs reconciliation. Keep the ledger and restore the original campus identity.
4. For an authorized fresh start, use `npm run db:migrate` or start the new API once. They share the same migration lock. An empty users collection is supported. The only application data created for a new database is the UI workspace and its binding. Indexes and migration metadata are created without seeding example data.
5. Require a successful `npm run db:check` and `/ready`. Verify a guest reports request returns HTTP 200 with a real count. A new database should return zero. Review any orphaned media separately before approving a cleanup. The cleanup window excludes objects created before the current campus record.

On `CAMPUS_RECONCILIATION_REQUIRED`, check the active campus record and surviving campus references. Avoid reassigning records to a newly created ID. On `DATABASE_NOT_INITIALIZED`, check the ledger, binding and indexes. Rolling back the API cannot undo database deletion.

## Missing reports

Check the site mode and the browser's actual API origin first. Sample previews, a developer database and Atlas have separate records. Reset search and category filters and compare the first unfiltered response's `meta.total` with the rendered feed. A timeout or a non-200 response needs connectivity or API investigation.

Run the operator-only `--reports` check against the intended database. It reports aggregate counts only and limits the scan to 15 seconds. `public` uses the same visibility rules as Browse. `samples` are excluded in production. `trash`, `archivedOrRejected`, `outsideBinding` and `missingReporter` help explain missing records and inconsistent references. These groups can overlap. Compare the configured database name, campus binding and migration ledger with a known backup before considering repairs. Never seed a live database or automatically move or reassign records.

## Staff pilot

Keep `FEATURE_STAFF_ACCESS=false` on live services pending a separate rollout decision. Deploy both builds to an isolated environment first. Use an isolated Atlas database, a separate private bucket and a test mailbox. No new paid service is needed.

1. Check out the same revision for the web and API services. Migration `003-staff-grants` adds a unique university and email index and a paginated staff list index on the new `staffgrants` collection. Session proof fields are optional. No existing accounts or roles are rewritten. Use `npm run db:migrate` in isolated development and `npm run db:migrate -- --check` to verify the configured database. Production startup uses the existing pending migration runner.
2. Verify a real, password-enabled campus account through the normal flow. An authorised operator checks its identity, verified status, active campus, absence of suspension or pending deletion and exact MongoDB user ID. Prefer an ordinary account with no permanent privileges. Set that ID in the API host's `STAFF_OWNER_ID`. A staff email, public profile name or browser flag cannot appoint the owner.
3. Set `STAFF_MFA_KEY` once in a private secret store. Generate 32 random bytes with a secure generator and use the unpadded base64url representation. Do not copy keys between environments, regenerate them during a build or paste them into issue trackers. Keep an encrypted backup. Changing the key makes enrolled factors unreadable. Restore the original key if changed in error.
4. Set `CAMPUS_STAFF_EMAILS` to the exact approved, comma-separated university addresses. Check the first `CLIENT_ORIGIN` is the intended web origin for invitation links, and confirm SMTP and the verified sender. Set `FEATURE_STAFF_ACCESS=true` only in the authorised pilot environment and restart that API. No new public variables are needed.
5. The owner opens **Profile → Staff access** or `/admin`. Confirm the password to request a code at the registered address. Enrol an authenticator using the in-browser QR or manual setup key. Save the six recovery codes in a safe place. The application never emails passwords or authenticator secrets.
6. In **Staff and access**, invite a security officer or administrator. Confirm the listed permissions and duration. New staff create a normal account with their own password and issued staff number before using their invitation. A resend invalidates the previous code. Invitations last 24 hours, setup challenges last ten minutes and the resend cooldown is one minute. An invitation only becomes usable after SMTP accepts it. The access period starts when the invitation is issued.
7. Verify that security staff can open claims and pickups but cannot see administrator analytics or staff controls. Inspect **Access history** and the Review centre audit log. Test session locking, recovery, role change, revocation, expiry and email failure with isolated accounts. Verify SMTP delivery and cross-site cookie behaviour from a physical mobile browser before considering rollout.

**Access and recovery.** Staff access is a 15-minute elevation of one browser session. Unlocking rotates the session. Role changes invalidate the old grant version and end the affected staff member's sessions. Locking keeps their ordinary account signed in. The original campus account role is unchanged. Review existing permanent admin and security assignments separately, as they keep their existing privileges outside this pilot. Do not give a managed staff member a parallel permanent role.

The authenticator uses the standard six-digit, 30-second [TOTP profile](https://www.rfc-editor.org/rfc/rfc6238) with an adjacent-step clock allowance. The API stores the factor encrypted with JOSE and keeps only digests of invitation and recovery codes. Recovery requires the account password and a saved code, then replacement authenticator confirmation. This invalidates the previous factor, the whole previous code set and previous sessions. If staff lose every factor, the owner can revoke and reinvite after verifying identity. If the owner loses all factors, stop the pilot and use the approved operator recovery process with an independently verified replacement account. Changing the owner invalidates grants issued by the former owner. Reinvite staff explicitly. Never reset by editing factors or disclosing codes to support.

**Rollback.** Revoke pilot grants before ending a pilot. Turning the flag off and restarting the API removes the managed routes and ignores managed session privileges. Leave the new collection, key backup and audit records intact. Existing permanent roles still apply. Disabling alone does not revoke saved appointments. Before re-enabling after an incident, inspect grants, invalidate affected sessions and obtain approval. No collection drop or reverse migration is needed.

## Provider checks

For a deployment check set `CHECK_PROVIDERS_UNTIL` to a UTC ISO timestamp a few minutes ahead on the API. Each startup before that time logs two `provider_check` results after readiness. SMTP verifies relay authentication only. Storage uploads a unique one-pixel PNG under `diagnostics/`, checks metadata, signed read and anonymous denial, then deletes it. Inspect that prefix if cleanup fails. Verify inbox delivery separately with a consenting UI user.

## Roles, backup and recovery

For a local rehearsal, start a disposable MongoDB instance on loopback port 27439 or set `DRILL_PORT` to its port. With MongoDB Database Tools in PATH, run `node scripts/restore-drill.mjs`. It ignores application URLs, restores synthetic records into a second generated database, compares documents and indexes, and removes its own fixtures. This does not verify a live Atlas or media backup.

Before database changes, pause writes and background jobs. Back up the private bucket alongside Atlas and retain a manifest with object keys and counts. Run MongoDB Database Tools on an encrypted volume. Use restricted configuration files outside the repository containing the source read-only URI and an isolated restore URI. Confirm the database name and use an empty restore destination.

```sh
umask 077
archive="campusfind-$(date -u +%Y%m%dT%H%M%SZ).gz"
mongodump --config="$SOURCE_CONFIG" --db=campusFinds --gzip --archive="$archive" &&
sha256sum "$archive" > "$archive.sha256"
```

Resume service once the backup and manifest are complete. Store both with restricted access. For a restore drill use a separate cluster without outbound mail or workers.

```sh
sha256sum -c "$archive.sha256" &&
mongorestore --config="$RESTORE_CONFIG" --gzip --archive="$archive" --stopOnError \
  --nsInclude='campusFinds.*' --nsFrom='campusFinds.*' --nsTo='campusfind_restore_dev.*'
```

Restore media to an isolated private bucket. Compare collection counts, indexes and object keys. Point only the drill environment at these copies and run `npm run db:check`. Verify the UI workspace, migrations and private image reads before considering a cutover. Keep the original deployment intact for rollback. Never start the app against an unverified restore.

Outside the pilot, keep the existing controlled provisioning process for permanent roles. An authorised operator must verify the person's campus, record the change and confirm the intended permissions. Keep ordinary approved staff in the standard member role. Avoid shared passwords and use the campus binding for every operator query.

Restrict Atlas network access to the actual API ingress and approved operator hosts where the connectivity design allows. Use least-privilege Atlas and S3 credentials. Keep an encrypted, separately controlled database export and private media backup. Verify a restore against an isolated database and bucket. Protect retained copies of claims, evidence and accounts with the same access policy as the live systems.

Use the [deployment rollback procedure](DEPLOYMENT.md) for application issues. Review any reconciliation or retrospective retention separately before applying it. Use local test fixtures when checking cleanup behavior. `npm run storage:cleanup` counts unattached candidates older than 48 hours. Review the count, confirm the intended environment and use `npm run storage:cleanup -- --apply` only after approval. Cleanup preserves attachments linked to current or historical evidence, reports, active statuses and belongings. The archive and orphan cleanup commands use the selected API environment.

## Report visibility and startup

An unlocked owner can select **Overview → Check report visibility** to compare Browse with the API in use. The check reads aggregate counts only, runs on demand, has an eight-second aggregation limit and allows two requests per minute. Report groups can overlap. Production excludes samples. Clear Browse filters and check the API target, campus binding, trash, archives and reporter links before investigating data loss. Do not reassign records, unhide samples or seed production to fill a gap.

Compare Render's `api_start_stage` events for database connection, campus binding, migrations and worker startup. Timings are cumulative milliseconds since the API entry point started. A successful boot ends with `api_ready`. On failure, check the phase and sanitised diagnostic in `api_start_failed`. Host wake time before Node starts is outside this measurement. A public `/ready` response of 503 with reason `starting` covers normal connection and startup work. A disconnected database returns `database`.

## Student review pilot

1. Keep `FEATURE_STUDENT_REVIEW=false` by default. Complete the staff pilot first. Migration `004-student-review` adds a partial index for the campus and restriction expiry queue. The optional private field lives on the existing user. No user backfill or role changes are needed.
2. In an isolated environment enable the switch on the API and restart it. Only an unlocked owner or appointed administrator may open **Students**. Search with the full university email or matric number. Never put student identifiers in URLs. Confirm the case and identity before choosing a reason, duration and final confirmation.
3. A restriction lasts 1, 3, 7 or 14 days. It ends existing sessions and blocks sign-in until restoration or expiry. The workflow excludes staff, existing permanent suspensions, pending deletion requests and students with active claims or outstanding handovers. Reports remain in place.
4. A restricted student can use their school email and password to submit one appeal from sign-in. This grants no session. A reviewer can restore access immediately. Only a different reviewer may confirm the existing end date. The student can check the decision at sign-in. Review the **Appeals** queue regularly during the pilot. Use the recorded action, reviewer, time and review ID to investigate a decision.
5. Before rollback resolve active reviews and restore access where appropriate. Disabling the review flag lifts temporary enforcement. Re-enabling it before expiry reactivates any remaining restrictions. Disable this flag before disabling staff access. Existing account-deletion suspensions remain enforced. Retain the additive index and audit history.

## Web Push

Run `npm run push:keys` once. Store the key pair and contact URI in Render. Keep the private key server-only and stable between releases. Members opt in from Alert settings. Expired device subscriptions are removed by the delivery worker. The in-app feed works without VAPID. Sleeping instances resume queued work when Render starts the service. Use the browser acceptance checks with a test device.

## Cost and capacity

CampusFind retains Vercel Hobby, Render Free, Atlas Free, private Supabase Storage and Brevo Free. Hosting usage has to be verified in those dashboards. The figures here are planning estimates.

| Resource | Check | Planning example and trigger |
| --- | --- | --- |
| MongoDB Atlas | Data and index size, connection count, query latency and slow scans. | At 1,000 verified members and 100 campus-wide notices, per-account fan-out can create about 100,000 inbox entries. Measure entry and index size before changing retention. Upgrade or change fan-out once free storage or delivery latency limits the recovery workflow. |
| Supabase Storage | Private bucket bytes, cached and uncached egress, abandoned uploads and download failures. | Three 350 KB photos per 1,000 reports would use about 1.05 GB before evidence or overhead. Check actual output sizes and egress before rolling out extra copies. The Free storage allowance is 1 GB. |
| Render | Instance hours, starts, memory, matching backlog and response percentiles. | A 15-minute inactivity window can lead to a cold start. Monitor time to readiness and oldest queued recovery work. Consider an always-on instance if delays materially affect recovery. |
| Vercel | Requests, data transfer, builds and external origin metrics. | Same-origin proxy transfers API responses and uploads through Vercel. Compare a preview with direct mode before switching. |
| Brevo | SMTP delivery logs, quota, suppression and rejected recipients. | One verification code per new registration plus resend and reset traffic. Confirm the account's daily allowance before adding optional messages. An upgrade is justified if necessary authentication mail consistently approaches the allowance. |

[Render Free](https://render.com/docs/free) · [Vercel limits](https://vercel.com/docs/limits) · [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) · [Supabase pricing](https://supabase.com/pricing) · [Brevo pricing](https://www.brevo.com/pricing/)
