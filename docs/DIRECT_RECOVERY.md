# Direct recovery review

Baseline for the feature branch is 295d52d. The browser fixtures use a black wallet near Kenneth Dike Library, disposable campus accounts and private test storage. No production submissions.

## Proposed states before implementation

| Screen | What the student sees | Primary action | Return path |
| --- | --- | --- | --- |
| Browse → Lost | Black wallet · Last seen near Kenneth Dike Library · Illustration or actual photo | I found this | Same listing and filters |
| Browse → Found | Black wallet · Found near Kenneth Dike Library · Membership does not establish ownership | This may be mine | Message finder or send a lead |
| My listing | Public facts, response count, privacy guidance | View responses | Edit or manage |
| Private request | Wallet · I have it / At a desk / Only saw it · Message to poster · Separate observation for staff | Send privately | Activity → case reference |
| Poster review | One introductory message, custody unconfirmed | Accept and reply | Verify separately, decline or block |
| Private verification | Wallet · independent detail · optional receipt, last seen place, time and linked report | Send for review | Track case |
| Activity | Status, latest change, next actor, linked conversation | Track claim or continue chat | Alert opens same case |
| Staff | Original accounts side by side · evidence versions · custody · conflicts | Request evidence or record decision | Staff queue |
| Return | Agreed place, outstanding confirmations or desk collection code | Confirm transfer or receipt | Read-only receipt |
| Alerts | Needs action / Messages / Matches / Community / All | Open referenced case | History retained |
| Community | Groups / Private / Channels · search · unread | Open conversation | Discussion archive, statuses and people |
| Post | Safe public facts and separately labelled staff-only details | Preview then publish one report | Edit without losing draft |

The following rules apply across these states. The first message never opens unrestricted chat. A sighting conveys no custody. Neither person sees the other’s proof. Suggested matches, submitted claims, physical receipt and confirmed returns are separate events. A network retry must reuse the same case.

## Review evidence

The [captures](review/) use disposable accounts and synthetic wallet records. The small development badge is local to Next.js. The test marks the wallet illustration as a reference image. The photo check holds the response open, returns a 503 and serves the reference on manual retry. It verifies decoded image dimensions and that the primary action is reachable during loading.

| Screen and role | Next action and destination | Evidence |
| --- | --- | --- |
| Guest on Lost | I found this → sign in → private request | Chromium resumed the same wallet in dark mode without sending a message, publishing or opening a camera. |
| Finder on Lost | Send privately → Activity | One listing, one case and one poster alert after retry. API and two Chromium sessions. |
| Poster on Lost | Review request → Accept and reply or Verify privately | Accepted chat reopened for the other person. The other party’s observation stayed private. Separate approval required. |
| Owner on Found | This may be mine → Send for review → Track case | API and Chromium verified the owner had no prior reports. The finder received a separate View case alert. |
| Existing linked pair | Send a message and optionally link the original loss | API reused the same enquiry. An active matched claim prevents submitting a second direct claim, and vice versa. |
| Witness, competitor and outsider | Lead or Wrong item affects one enquiry | API denied ownership from a sighting, competing approval, another party’s withdrawal, proof reads and blocked conversation access. |
| Assigned staff | Compare versions → request more, decline, hear appeal or record decision | API covered conflict of interest, reassignment, staff-only signed files and expiry against isolated storage. Decision notes stay private. |
| Finder and owner | Confirm custody → handover → both confirm | One confirmation left the case open. A disputed partial handover required staff release and new custody. A retried completion produced one receipt. |
| Desk | Acknowledge deposit → schedule → claimant displays code → assigned staff verify | API covered access, early requests, rescheduling, invalid attempts, retries, collection and replay. Test expiry on a real device separately. |
| Bell | Needs action → Review request, Track case, View collection | A read receipt does not close a task. Simulated time covered reminder deduplication, rescheduling, dispute and completion. Generic lock-screen alerts contain no case details. |
| Community | Groups → Study, Private → recovery, Channels → announcements | Two browser sessions exchanged a Study message with unread count. API tests covered edits, saved messages, removal, visibility, moderation and admin-only posting. |
| Post | Preview → confirm public facts and private clue | Isolated Chromium exercised simulated camera, upload failure and retry. Verify camera refusal and draft recovery on physical devices. |
| Layout and accessibility | Form, retry and submit controls | Claim form overflow checked at 320, 390, 412, 768 and 1280 CSS pixels. Also checked 640 × 450 CSS reflow, equivalent to a 1280 × 900 viewport at 200%. Actual OS zoom, keyboard and screen reader checks remain. |

### Integrity and follow-up

- The replica-set run used a disposable, single-member MongoDB on loopback, not Atlas. Two concurrent approvals returned one success and one conflict. Test-only standalone MongoDB still supports the repository CI suite. Live environments require transaction support.
- A case carries its own evidence versions, custody, contact state, event history and pending notifications. Report reservations and linked updates are committed together. Reading an alert never authorises the associated action. The assigned reviewer must still check originals, timing, routes and whether public photos disclosed a clue.
- Collection alerts are due 30 minutes before the scheduled time. Short-notice appointments already have the scheduling alert. The existing process drains up to ten due cases per minute while awake and checks on startup. It skips past appointments. Changes to the appointment, a dispute or either confirmation cancel the old reminder. Optional quiet hours silence device push from 22:00 to 07:00 in Lagos. The in-app history remains.
- The 14-day cohort keeps its existing denominator of unique eligible lost reports. A confirmed direct return counts at most once for its original or linked lost report. Found-only claims have no lost report in that denominator. Approvals, dismissals and self-recovery do not count as handovers.

## Safe review and rollback

1. Use isolated MongoDB and test storage. Migration 005 adds Enquiry and ContactBlock indexes. Migration 006 ensures the sparse collection reminder index is present on earlier review databases. Verify with the existing migration command before enabling review traffic. Keep the same-origin proxy. Never seed live data.
2. The API and web build opt in separately with `FEATURE_DIRECT_RECOVERY=true` and `NEXT_PUBLIC_DIRECT_RECOVERY=true`. Both default off in production. Development and tests enable direct recovery. Enable both together only in an isolated review. The Community layout and changes to existing matched claims are independent of those flags.
3. `PUBLIC_WORDING_MODE=off` is the default. A factual template remains available offline. Optional `shadow` and `local` modes use a pre-provisioned loopback runtime only. It receives the report type and two field-presence indicators and can select only one of two sentence orders. No keys, downloads or paid provider are required. Never enable it as a decision service. Evidence stays with the campus reviewer.
4. To roll back, pause new intake and reconcile active reservations before disabling the web and server flags. Revert the branch for shared UI changes. Retain the new collections, version history, evidence and indexes. Do not drop data, clear locks manually or reissue a code without an authorised review.

## Remaining release gates

- The read-only public URL was inaccessible from the review environment. Live authentication, Brevo, private Supabase storage, push delivery, Atlas failover and multi-device read sync require an authorised sandbox. No personal accounts, live reports or provider settings were changed.
- Check the mobile browsers, denied camera, offline recovery, virtual keyboard, screen reader focus, role changes, revoked access, historic links, retained drafts and long conversation history. No student success rate was measured. Keep the target of nine unaided completions out of ten in each direction.
- Still open are staff escalation policy and reassignment, legacy and direct review parity, full historical photo inspection, route plausibility, per-field social privacy and block propagation, saved-history search, attachment support, and retention for embedded evidence and chat. Room drafts are session-scoped memory only. Private drafts do not persist across reload.
- Existing device push uses a generic empty payload and opens Alerts. Precise encrypted references, per-mention and reply preferences, and cross-channel deduplication are unfinished. Private language inference is disabled. The conservative local comparison supports English clues, never calls a model and cannot approve or reject a claim. Keep this branch in review.
