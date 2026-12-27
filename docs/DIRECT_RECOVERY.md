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

The [before and after captures](review/) use disposable accounts and synthetic wallet records. They show screen states at the time of the walkthrough. A later layout pass moved flagging below the main action. The development badge is local to Next.js.

| Journey and gate | Expected result and destination | Evidence and remaining checks |
| --- | --- | --- |
| Guest listing → sign in | Restore the intended action without sending | Protected destination implemented. Verify the full guest and expired-session paths on devices. |
| Lost → I found this | Poster gets Review request. One listing and one conversation survive retries. | Two signed-in Chromium sessions through Next and API assertions passed for the recovery flow. |
| Found → This may be mine | Receipt and Track case without a lost report. Finder sees View case. | Chromium and API assertions passed. No new public post. |
| Witness / wrong item / outsider | Separate thread, no ownership or custody, local closure, no proof access | API assertions for sighting, wrong item and outsider. Role change, suspended account and cross-campus cases need more coverage. |
| Submission and review | Unassigned reviewers see no answers. Assigned reviewers request another version, decline or review an appeal. | API assertions. Historical public facts and photos require human inspection. No score grants ownership. |
| Handover | Confirm custody first. Multiple active claims prevent release. Require both acknowledgements or verified desk collection. | API tests cover contention, invalid code, collection, replay and a retried receipt. Standalone fixtures do not prove Atlas transactions under concurrent writes. |
| Alerts | Open the case even without push. Read history is separate from case state. | Notification records and destinations asserted. Verify cross-device read state, delayed delivery, denied push and closed-app routing. |
| Rooms | Study without a title, per-member visibility and admin-only announcements | API tests cover unread state, permissions, edits, save, hide, delete and moderation. Check two devices, typing, keyboard, old links and deep scrolling. |
| Post | Public preview, optional private clue and unknown date | Check private uploads, removal, edits, offline draft recovery and camera denial on real devices. |
| Access and layout | No action hidden by a toast. Controls usable with keyboard and assistive technology. | Claim form overflow checked at 320, 390, 412, 768 and 1280 CSS pixels. Dark theme, 200% zoom, screen reader, very slow images and physical devices still need a pass. |

## Safe review and rollback

1. Use isolated MongoDB and test storage. Migration 005 adds Enquiry and ContactBlock indexes. Verify with the existing migration command before enabling review traffic. Keep the same-origin proxy. Never seed live data.
2. The API and web build opt in separately with `FEATURE_DIRECT_RECOVERY=true` and `NEXT_PUBLIC_DIRECT_RECOVERY=true`. Both default off in production. Development and tests enable direct recovery. Enable both together only in an isolated review. The Community layout and changes to existing matched claims are independent of those flags.
3. `PUBLIC_WORDING_MODE=off` is the default. A factual template remains available offline. Optional `shadow` and `local` modes use a pre-provisioned loopback runtime only. It receives the report type and two field-presence indicators and can select only one of two sentence orders. No keys, downloads or paid provider are required. Never enable it as a decision service. Evidence stays with the campus reviewer.
4. To roll back, pause new intake and reconcile active reservations before disabling the web and server flags. Revert the branch for shared UI changes. Retain the new collections, version history, evidence and indexes. Do not drop data, clear locks manually or reissue a code without an authorised review.

## Remaining release gates

- Real deployment access, institutional staff policy and student testing are pending. Run the public walkthrough read-only. Use authorised test infrastructure for email, files, push and Atlas failover. No student completion rate has been measured.
- Test cross-flow contention with legacy approved matches, delayed staff escalations, missed appointments, desk reassignment, account deletion, archival and expiry. Review retention limits for embedded evidence, room reactions and history. Manually compare last-seen, noticed and discovery times and routes. There is no private Llama inference or automated decision.
- Existing push stays generic. Precise encrypted routing, grouped cross-channel deduplication, quiet hours, private unread cursors, full saved-message search, offline chat drafts, attachments and comprehensive block propagation across legacy social surfaces require further work. Keep the branch in review.
