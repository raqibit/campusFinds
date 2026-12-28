# Environment reference

Set local values in a git-ignored `.env` or `.env.local` using [.env.example](../.env.example) as the template. Shell variables take precedence over files. Development file precedence is listed below. Next.js uses its native per-environment precedence. Express test and production processes take their values from the environment. Preview and CI must use isolated services or controlled fixtures.

Use the Vercel environment scope for each frontend deployment. Every `NEXT_PUBLIC_*` setting and the three campus labels are visible in the built site. Use Render's environment settings for API configuration and credentials. Save changes and redeploy or restart the owning service. After a change, check `/ready` through Vercel and directly on Render. Use the [provider checks](OPERATIONS.md#provider-checks) for storage and mail.

## Starting a development checkout

Use the folder printed by the launcher. A wrapper running `npm --prefix work/campusfind-upstream` changes the working directory. Files beside the wrapper do not configure that checkout.

1. In the active checkout, create a git-ignored `.env.local` from `.env.example` if one does not already exist. Generate a fresh private JWT secret. Use a development-only Atlas user and a TLS URI ending in a database name such as `campusfind_dev`.
2. Use the private development bucket, region and S3 endpoint from Supabase Storage. Both S3 access keys are required. A browser publishable key cannot authenticate the S3 client.
3. Run `npm run dev -- --check` to validate the local API settings without opening a database connection, sending email or applying migrations. This checks format only. Then run `npm run dev`.
4. For a UI-only session, explicitly choose the sample preview when prompted or run `npm run dev -- --demo`. This skips Express, clears API routing for the web process and uses fictional data. Restart without the flag to use configured services. Non-interactive launches never opt into sample mode on a configuration error.

The Desktop wrapper passes these flags through `npm run start -- --check` and `npm run start -- --demo`. Inside the checkout, `npm start` remains the Next.js production command.

## Vercel and shared labels

| Variable | Purpose and visibility | Development value | Production requirement | Action and redeploy |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Legacy setting | Omit | Omit or use `/api` with the target | Vercel production converts an existing absolute API base into a same-origin rewrite. |
| `NEXT_PUBLIC_SITE_URL` | Canonical HTTPS origin and social previews | `http://localhost:3000` | `https://ui-campusfinds.vercel.app` | Set explicitly if needed. Defaults to the Vercel production hostname when available. |
| `NEXT_PUBLIC_DEMO_MODE` | Optional public flag for local demo data | `false` | `false`. Production builds ignore `true`. | Optional. Rebuild if set. |
| `CAMPUSFIND_PREVIEW_FIXTURES` | Set to `true` only on a Vercel preview branch without an API to browse labelled sample data. An explicit API setting takes precedence. | Omit | Ignored outside Vercel Preview. | Rebuild the preview after changes. |
| `NEXT_PUBLIC_MAINTENANCE_MODE` | Optional public flag for a frontend maintenance screen | `false` | Default off. | Optional. Rebuild to change. |
| `NEXT_PUBLIC_API_STARTUP_MS` | Optional browser readiness window in milliseconds | `75000` | Defaults to 75 seconds, allowed range 60–90 seconds. | Optional. Rebuild on change. |
| `NEXT_PUBLIC_APPLE_SIGN_IN_ENABLED` | Optional public sign-in action | `false` | `false` unless Apple and callback settings are provisioned. | Configured. Rebuild on change. |
| `API_PROXY_TARGET` | Server-only rewrite origin | `http://127.0.0.1:5000` | `https://campusfind-api-c0x0.onrender.com` | Rebuild when changed. |
| `VERCEL_ENV`, `VERCEL_PROJECT_PRODUCTION_URL` | Provider-supplied mode and canonical fallback hostname | Omit | Vercel supplies these where exposed. Keep the explicit site URL. | Provider-managed. |
| `CAMPUS_NAME` | Shared public campus name | `University of Ibadan` | Same value on Vercel and Render. | Configured. Redeploy both if changed. |
| `CAMPUS_SHORT_NAME` | Shared public campus code and database binding | `UI` | Keep the existing `UI` binding. | Configured. |
| `CAMPUS_EMAIL_DOMAIN` | Shared public institution domain | `ui.edu.ng` | Keep `ui.edu.ng`. The UI rules also accept `stu.ui.edu.ng` for regular students and `dlc.ui.edu.ng` for DLC students. | Configured. |

## Render core configuration

| Variable | Purpose and visibility | Development value | Production requirement | Action and redeploy |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | Server mode | `development`; integration uses `test` | `production` | Configured. |
| `PORT` | Express listener | `5000` | Use Render's injected port. | Provider-managed. |
| `API_PUBLIC_URL` | Public origin used by links and media redirects | `http://localhost:5000` | HTTPS API origin. Render fallback below applies if empty. | Leave unset on Render to use the service URL. |
| `RENDER_EXTERNAL_URL` | Provider-supplied public service origin | Omit | Render supplies it. The parser accepts it when `API_PUBLIC_URL` is absent. | Provider-managed. |
| `CLIENT_ORIGIN` | Exact comma-separated origins for CORS and cookie mutations | `http://localhost:3000,http://127.0.0.1:3000` | `https://ui-campusfinds.vercel.app` | Configured. Restart if a trusted origin changes. |
| `AUTH_COOKIE_SAME_SITE` | Session cookie policy | `lax` | `lax` for the same-origin frontend | Restart after a change. |
| `TRUST_PROXY_HOPS` | Number of trusted ingress hops for Express IP limits | `0` | One on Render by default. Only the nearest X-Forwarded-For hop is trusted. | Review before changing. Restart on change. |
| `MONGODB_URI` | Required server-only database credential | Isolated named Atlas development database | Existing TLS Atlas URI with appropriate database permissions. | Preserve existing value. Restart after rotation. |
| `JWT_SECRET` | Required server-only key for sessions and verification codes | Generated key of at least 32 characters | Existing key of at least 64 characters. | Preserve. Rotation affects active sessions and outstanding codes. |
| `CAMPUS_STAFF_EMAILS` | Optional private list of approved institutional addresses | Empty | Use exact addresses for approved ordinary staff. Role provisioning is separate. | Optional. Restart on change. |
| `FEATURE_STAFF_ACCESS` | Optional Render-only switch for the owner workspace and managed grants | `false` | Leave off until isolated staff acceptance testing passes. | New, optional. Restart the API when changing it. |
| `FEATURE_STUDENT_REVIEW` | Optional Render-only switch for exact student lookup, temporary restrictions and appeals | `false` | Requires `FEATURE_STAFF_ACCESS=true` and its owner and MFA settings. Keep disabled until policy and pilot approval. | New, optional. Restart the API when changing it. Review active cases before disabling. |
| `STAFF_OWNER_ID` | Render-only ID of one verified CampusFind user | Empty | Required when enabling the pilot. Check the campus, identity and support process before appointment. | New, operator selected. Restart the API. |
| `STAFF_MFA_KEY` | Render-only encryption key for staff authenticators | Empty | Required when enabling the pilot. Use a separate random 32-byte base64url value per environment, distinct from JWT credentials. | New, generated once. Keep a protected backup. Restart the API. |
| `CAMPUS_REPORTING_STATIONS` | Optional list of approved QR station landmark IDs | Empty | Set IDs only after each location approves its signage. An empty list hides station labels. | Optional. Restart on change. |
| `FEATURE_BELONGINGS` | Server-controlled private belongings registry for verified students | `false` | Enable during a controlled pilot after applying the schema and testing private uploads. | Optional. Restart on change. |
| `FEATURE_RECOVERY_TAGS` | Server-controlled QR tag creation and finder notices | `false` | Requires belongings and device tests of printed labels. | Optional. Restart on change. |
| `CHAT_RETENTION_DAYS` | Optional TTL for case messages covered by retention at completion | Omit | Set only after policy approval. Setting range is 1–3650 days. | Optional. Restart on change. |
| `RUN_API_INTEGRATION_TESTS` | Test runner opt-in | `1` in an isolated test shell | Omit. | CI and local tests only. |

## Render integrations

| Variable | Purpose and visibility | Development value | Production requirement | Action and redeploy |
| --- | --- | --- | --- | --- |
| `UPLOAD_STORAGE` | Private media backend, fixed to Supabase S3 | Private Supabase storage via S3 | `s3` | Configured. |
| `S3_BUCKET` | Private bucket name | Separate private bucket ending in `-dev` | `campusfind-media` | Configured. |
| `S3_REGION` | S3 signing region | Supabase project region | `eu-central-1` (Frankfurt). | Configured. |
| `S3_ENDPOINT` | S3-compatible API endpoint | Development Supabase S3 endpoint | Use `https://<project-ref>.storage.supabase.co/storage/v1/s3` from the production project's S3 settings. Keep the bucket name separate. | Verify the endpoint and both S3 credentials in Render. Restart on change. |
| `S3_PUBLIC_ENDPOINT` | Optional externally reachable endpoint used when signing links | Same URL as storage, or omit | Omit when the S3 endpoint already works for signed links. | Optional. Restart on change. |
| `S3_ACCESS_KEY_ID` | Server-only S3 credential for custom endpoints | Development Supabase S3 key ID | Existing Supabase key ID. | Preserve. Restart after rotation. |
| `S3_SECRET_ACCESS_KEY` | Server-only S3 secret | Development Supabase S3 secret | Existing Supabase secret. | Preserve. Restart after rotation. |
| `SMTP_HOST` | Required verification mail relay | Local Mailpit at `127.0.0.1`, or omit for development console delivery | `smtp-relay.brevo.com` | Configured. |
| `SMTP_PORT` | Relay port | `1025` for Mailpit | `2525` for Render Free with Brevo. | Configured. |
| `SMTP_SECURE` | Implicit TLS mode | `false` | `false` with port 2525. The API requires STARTTLS. | Configured. |
| `SMTP_USER` | Server-only SMTP login | Omit for Mailpit | Existing Brevo SMTP login. | Preserve. Restart after rotation. |
| `SMTP_PASSWORD` | Server-only SMTP key | Omit for Mailpit | Existing Brevo SMTP key. | Preserve. Restart after rotation. |
| `EMAIL_FROM` | Verified sending address | `no-reply@example.edu` | Existing Brevo-verified sender. | Preserve. Restart if changed. |
| `VAPID_PUBLIC_KEY` | Optional browser-facing push key served by the API | Empty | Configure the one-time stable public key on Render. | Add with the next two entries to activate push. Restart. |
| `VAPID_PRIVATE_KEY` | Server-only push signing secret | Empty | Corresponding private key. | Optional. Keep the same key across releases. |
| `VAPID_SUBJECT` | Push contact URI | Empty | Controlled `mailto:` or HTTPS URI. | Optional. Restart on change. |
| `LOCAL_AI_URL` | Optional server-only model endpoint | `http://127.0.0.1:8081` with the worker | Omit for the baseline matcher. | Optional. Restart to change. |
| `LOCAL_AI_MODE` | Optional model scoring mode | `shadow` | Preserve `shadow`. | Configured. |
| `MATCH_SCORING_VERSION` | Matching scoring contract | `baseline-v1` | Preserve `baseline-v1` until evaluation. | Configured. |
| `MATCH_CANDIDATE_THRESHOLD` | Minimum candidate score | `60` | Preserve `60`. | Configured. |
| `MATCH_ALERT_THRESHOLD` | Minimum score for an alert | `75` | Preserve `75`. | Configured. |
| `IMAGE_EMBEDDING_API_URL` | Optional external image model endpoint | Empty | Omit unless configured with explicit consent and approved privacy handling. | Optional. Restart on change. |
| `IMAGE_EMBEDDING_API_KEY` | Server-only optional image model key | Empty | Stored only on Render if enabled. | Optional. Restart on change. |
| `IMAGE_EMBEDDING_MODEL` | Image model identifier for compatible comparisons | `external-image-embedding` | Use a stable model revision when configured. | Optional. Restart on change. |
| `OPENAI_API_KEY` | Server-only optional text embedding credential | Empty | Omit for the local matcher. | Optional. Restart on change. |
| `OPENAI_EMBEDDING_MODEL` | Optional external text model | `text-embedding-3-small` | Used only when that adapter is configured. | Optional. Restart on change. |
| `APPLE_CLIENT_ID` | Apple Services ID | Empty | Configure only with Apple sign-in. | Optional. Restart the API and rebuild the client. |
| `APPLE_TEAM_ID`, `APPLE_KEY_ID` | Apple signing identifiers | Empty | Required with Apple sign-in. | Optional. Restart on change. |
| `APPLE_PRIVATE_KEY` | Server-only Apple signing key | Empty | Required with Apple sign-in. | Optional. Restart on change. |
| `AUTH_CALLBACK_URL` | Apple callback base without the provider suffix | Omit | Defaults to the API origin plus `/api/auth/oauth`. Same-origin mode uses the frontend origin plus that path. | Optional. Register the exact callback with Apple before enabling. |

The Next.js build derives the public campus-label variables and its same-origin API indicator from the selected configuration. Set the inputs above. Never put Atlas, SMTP, JWT, VAPID private or storage credentials in the frontend environment.

See [deployment](DEPLOYMENT.md) for activation and [operations](OPERATIONS.md) for provider checks.

## Database and media separation

The API loads development values in this order, with the first value taking precedence. Shell variables come first, then `.env.development.local`, `.env.local`, `.env.development` and `.env`. Production and test processes ignore those files. A local frontend can still use an explicitly configured remote API.

Use a [MongoDB Atlas connection string](https://www.mongodb.com/docs/atlas/driver-connection/) with TLS and an explicit development database name ending in `_dev` such as `campusfind_dev`. A development user must only have access to that database. Copy the [Supabase S3 endpoint and credentials](https://supabase.com/docs/guides/storage/s3/authentication) from an isolated development project. Never reuse the production service key in test infrastructure. The normal API accepts Atlas hosts under `mongodb.net` and HTTPS S3 endpoints under `supabase.co` ending in `/storage/v1/s3`. Verify provider hostnames before rollout if using a custom domain.

Create the private bucket in Supabase before starting the API. CampusFind never creates a bucket, changes its visibility or transfers existing data automatically.

Before switching an existing development dataset, inventory its reports and object keys, retain a backup and agree on a migration separately. Keep development data separate from the production campus.
