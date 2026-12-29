# Test CampusFind

## Verification

Use Node.js 22. GitHub Actions supplies an isolated database service for integration and browser tests. Unit tests and builds require no database service. A Vercel or CI build can use the reserved example hosts below to verify production metadata without calling a deployed service.

```powershell
npm ci
npm run lint
npm run typecheck
npm run server:build

$env:NODE_ENV = "test"
$env:JWT_SECRET = "campusfind-tests-only-signing-key"
npm test
Remove-Item Env:NODE_ENV, Env:JWT_SECRET

$env:NEXT_PUBLIC_SITE_URL = "https://campusfind.example.invalid"
$env:NEXT_PUBLIC_API_BASE_URL = "https://api.campusfind.example.invalid/api"
npm run build
npm run test:web
npm run test:proxy
```

## Isolated integration tests

Run the pull request workflow or use a dedicated test shell with the same disposable service as CI. Set `NODE_ENV=test`, `RUN_API_INTEGRATION_TESTS=1`, a test-only `JWT_SECRET` and the harness-provided `MONGODB_URI` before running `npm run server:test:integration`. Never use application credentials. The harness rejects external hosts, embedded credentials and connection options. Only test code opens this connection. Object tests run a temporary HTTP fixture with generated test content, exercise the S3 SDK and check download expiry. They need no Supabase account.

The integration suites choose a fresh database name and only clean up that generated database. They require an unauthenticated loopback test server and disable outbound SMTP. Run migrations against a disposable database before using the operational check on a release. The test suite verifies initial application, concurrent execution, recovery after a failed backfill, preservation of records and re-running a completed version.

| Suite | Coverage |
| --- | --- |
| Unit | Institutional identity, production environment checks, report photos, scoring, VAPID, pilot metrics, demo isolation and readiness state. |
| API integration | Authentication and mocked SMTP, atomic refresh, all-device logout, public search, role checks, profile privacy, upload validation, evidence access, report edits and trash, idempotent publication, matching, claims, moderation, case chat, handover, pickup codes, alerts, study, community, private belongings and revocable QR tags. |
| Rendered HTML | Public metadata with a configured origin, the setup screen without an API, manifest and linked assets, account-scoped theme before hydration. |
| Next.js rewrite | Loopback upstream readiness and health, multipart body, HTTP method, query, cookie headers, cache isolation and redirects. |

See [implementation progress](IMPLEMENTATION_PROGRESS.md) for observed results. Rendered-page and HTTP checks do not establish browser interaction or deployed service behaviour.

## Browser and preview acceptance

Install the optional browser runner in a clean test checkout and run the smoke suite. It uses a local mock API, covers cold startup, theme, guest results and the report entry, and checks the requested viewport widths in Chromium, Firefox and WebKit.

```sh
npm install --no-save --package-lock=false playwright@1.57.0
npx playwright install chromium firefox webkit
npm run test:browser
```

Chromium uses a simulated camera. The smoke test checks that only a direct camera action requests video, retakes and redaction work, capture releases the video track, and denial still allows a text report. Check an actual phone on an HTTPS preview too. Open **Post → I found an item**, allow camera access, check the rear lens, frame a harmless object, then cancel or take a picture. Check that the camera indicator turns off when leaving the app. Retry with permission blocked and try the phone camera and gallery options. Avoid publishing test data on a live campus.

### Architecture and account safety

`npm test` includes static module checks and isolated transport tests. The checks cover accidental server credential imports from web modules, model imports from routes, session changes while requests are pending, simultaneous refreshes and write replay prevention.

The isolated API suite checks request size and media type errors, exact error codes, cache and correlation headers, campus boundaries on both sides of a match, consistent list and detail output, partial map pins and removal of stored image features after consent withdrawal. Do not use a production database to run this suite.

### Phone release check

Keep the release in draft until a physical phone has passed the HTTPS preview check. Check which API and storage the preview uses before publishing. Use an isolated environment and a test account for test posts. If the preview uses the live API, stop at review unless the user has a genuine item to report.

1. Start signed in on the phone. Open **Post → I found an item**. Check that the rear camera is preferred. Check focus, rotation, detail in daylight and shade, permission denial, native camera fallback, gallery, retake, redaction and closing the camera on app switch.
2. Time a run from tapping **I found an item** through the success screen. Aim for under 30 seconds with a warm connection. Record the device, browser, build, lighting, timings and corrections separately for first permission prompts and cold starts. Automated timings exclude human interaction time.
3. On a plain background, try a black wallet. Check that the first photo fills the public fields automatically. Undo must keep user edits. For lost items, only an actual cover photo should trigger suggestions. Verify that changing the category clears generated text and keeps manual edits. Check that a busy scene still permits manual entry.
4. At KDL, tap **Use my location**. Check the ordering of the places and confirm the name. Verify that the published record has no coordinates unless you deliberately attach a pin. Deny location access and enter a place by hand.
5. Turn off networking, add a confidential clue, then review. Reconnect and confirm that no automatic post occurs. The photo and clue stay available in the open tab. On reload, reattach the photo and re-enter the clue. Confirm that the report appears once after publishing and that the public view excludes the clue.

### Nearby landmark references

The app filters against the active UI campus directory. The following are approximate published map points for suggestions. Verify them on campus before relying on their ordering. Other places remain available through manual search. No map service receives the device position.

- [Faculty of Arts](https://ranked.ng/place/faculty-of-arts-university-of-ibadan-ihhghy) and [Faculty of Law](https://ng.worldorgs.com/catalog/ibadan/university/facultyoflawuniversityofibadan) use approximate Ibadan Plus Code centres. These suggestions never replace a reporter’s coordinates.
- [Kenneth Dike Library](https://nigeria.worldplaces.me/view-place/38944184-kenneth-dike-library-university-of-ibadan.html) and [second KDL reference](https://atlasobscura.herokuapp.com/places/kenneth-dike-library)
- [Students’ Union Building](https://nigeria.worldplaces.me/places-in-ibadan/52835474-students-union-building-ui.html) and [Sultan Bello Hall](https://nigeria.worldplaces.me/view-place/74050369-sultan-bello-hall-university-of-ibadan.html)
- [Queen Elizabeth II Hall](https://nigeria.worldplaces.me/places-in-ibadan/56379009-queen-elizabeth-11-hall-university-of-ibadan.html) and [Queen Idia Hall](https://nigeria.worldplaces.me/view-place/79135101-university-of-ibadan-queen-idia-hall.html)
- [Nnamdi Azikiwe Hall](https://nigeria.worldplaces.me/view-place/22383297-nnamdi-azikwe-hall-university-of-ibadan-ibadan.html) and [Independence Hall](https://nigeria.worldplaces.me/review/182358354-independence-hall-ui.html)

### Authenticated browser checks

For the authenticated Community and found-report regression, keep Playwright installed and use the isolated test shell described above. It checks that photos upload only at publication, that guest sign-in preserves a report, and that excluded ID photos never upload. Run this separately from the other Next.js tests.

```sh
node --import tsx --test tests/session-browser.test.mjs
```

The pull request workflow runs this Chromium test with third-party cookies restricted. It signs in through the local Next rewrite and Express API, checks the profile and Community feeds, retries one status submission and verifies the stored campus, author and expiry. It clears the local storage hint and access cookie, verifies rotation, posts a discussion and reply, opens People and checks that logout ends access. It drops only its generated test database. Set `CAMPUSFIND_CHROMIUM_PATH` to an existing Chromium executable to use a local installation. Run the Next.js test suites sequentially so they do not compete for the development server lock.

The same test publishes a found report with a generated photo, signs out, loads the image through its public redirect and checks that the public feed omits the private identifying detail. Set `CAMPUSFIND_TEST_DIRECT=true` to repeat this test with separate localhost ports. Both hosts are loopback, so this direct test cannot establish third-party cookie acceptance between Vercel and Render.

Run `node --import tsx --test tests/staff-browser.test.mjs` with the same test environment as the Community test. It uses a mocked mailbox, two browser contexts and isolated student and owner accounts. It exercises staff enrolment, aggregate report checks, suspension, a password-confirmed appeal, restoration, fresh sign-in, invitation, revocation and locking. The default is the proxy with a light owner view. Set `CAMPUSFIND_TEST_DIRECT=true` for separate localhost ports and a dark owner view. The API integration suite also exercises an independent administrator, blocked actions and automatic expiry.

Set `CAMPUSFIND_TEST_BROWSER` to run one of the guest smoke engines. The CI workflow runs the guest suite in Chromium, Firefox and WebKit on pull requests and manual dispatch. The guest regression checks that a legacy browser preference cannot hide a real photo or category illustration. Use the physical-device checks below before enabling the hosted proxy and scanner features.

Use disposable, verified school-email test identities in isolated staging. Keep separate owner, finder, member, security and administrator accounts. Mailpit can accept all staged mail. Test on desktop Chrome, Safari and Firefox, Android Chrome and iOS Safari. Check widths from 320 to 1440 px with keyboard and reduced motion.

1. Enter as guest, browse and search, change filters, reach a genuine empty result and confirm access restrictions.
2. Simulate startup delays and offline reconnection. The report list should remain in a loading state during recovery. Verify the terminal retry and draft fields after reconnecting.
3. Register from an allowed domain. Verify a code, try incorrect and expired codes, trigger resend cooldown, sign in, reload, refresh and sign out. Run the same sequence in direct and proxy modes, with restrictive cookie settings.
4. Post one lost and one found report with images and a private clue. Try another submit after a simulated lost response. Confirm one report, inspect matching and push or in-app alerts, then edit or restore the item.
5. Submit evidence, review the claim as a staff account, send a private case message, schedule or complete pickup and confirm the item returned. Verify the evidence and chat are inaccessible to other students.
6. Check publication, upload retry, theme and keyboard navigation at mobile sizes. Feature-specific browser matrices remain release checks until executed.

For pressable controls with load or permission states, verify they explain how to proceed. In hosted previews, verify cookies, max-size multipart uploads, image redirects, a slow cold start, and absence of private response caching. Check Web Push while the application is installed where required.

Use public `/health` and `/ready` for a live smoke check. Conduct full workflows in staging or a coordinated pilot with authorised people, test data and harmless accounts.
