# CampusFind operations

## Service checks

Use `/health` for process liveness and `/ready` for readiness. Readiness includes database connection and startup work. A browser tab shares a bounded readiness probe and resumes safe reads. The API serves no-store responses. Record a request ID, feature, time and status when reporting a problem. Keep cookies, evidence, student identifiers and credentials out of issue descriptions.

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

## Missing reports

Check the site mode and the browser's actual API origin first. Sample previews, a developer database and Atlas have separate records. Reset search and category filters and compare the first unfiltered response's `meta.total` with the rendered feed. A timeout or a non-200 response needs connectivity or API investigation.

Run the operator-only `--reports` check against the intended database. It reports aggregate counts only and limits the scan to 15 seconds. `public` uses the same visibility rules as Browse. `samples` are excluded in production. `trash`, `archivedOrRejected`, `outsideBinding` and `missingReporter` help explain missing records and inconsistent references. These groups can overlap. Compare the configured database name, campus binding and migration ledger with a known backup before considering repairs. Never seed a live database or automatically move or reassign records.

## Roles, backup and recovery

Have a verified campus user request staff access through the project owner. An authorised operator reviews the identity and campus, then sets the existing user role through MongoDB and records the change through the institution's access process. Keep ordinary approved staff in the standard member role unless they need claim or pickup privileges. Provision the initial administrator this way. Avoid shared passwords and use the campus binding for every operator query.

Restrict Atlas network access to the actual API ingress and approved operator hosts where the connectivity design allows. Use least-privilege Atlas and S3 credentials. Keep an encrypted, separately controlled database export and private media backup. Verify a restore against an isolated database and bucket. Protect retained copies of claims, evidence and accounts with the same access policy as the live systems.

Use the [deployment rollback procedure](DEPLOYMENT.md) for application issues. Review any reconciliation or retrospective retention separately before applying it. Use local test fixtures when checking cleanup behavior. `npm run storage:cleanup` counts unattached candidates older than 48 hours. Review the count, confirm the intended environment and use `npm run storage:cleanup -- --apply` only after approval. Cleanup preserves attachments linked to current or historical evidence, reports, active statuses and belongings. The archive and orphan cleanup commands use the selected API environment.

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
