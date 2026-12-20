# CampusFind administration and account settings

**Pilot implemented, off by default.** The owner workspace at `/admin` includes an overview, operational queue counts, access history, invitation and role management, session locking and authenticator verification. See [the operating procedure](OPERATIONS.md#staff-pilot). The roadmap below retains proposed extensions for review. No owner or staff accounts are created during deployment.

### Pilot boundaries

- A protected API setting identifies one verified account. The owner confirms their password and mailbox, enrols an authenticator and stores recovery codes. No new command or public owner registration is needed.
- Only the owner can invite an allowlisted institutional address. Invitees register with the existing school email flow, their own password and a real staff number. The invitation contains a single-use code and a clean workspace link. There is no token in the URL.
- Security officers and administrators use the existing Review centre after a second verification step. Assignments apply campus-wide for 30, 90, 180 or 365 days. Desk-specific grants and additional moderator roles remain design proposals.
- The pilot retains the student-initiated deletion request flow with protection for the owner and active managed staff. A separate [student review switch](OPERATIONS.md#student-review-pilot) adds exact student lookup, time-limited suspension, appeals and access restoration for the owner and managed administrators. Staff cannot initiate permanent deletion or browse private conversations.
- Operations shows matching queues, failed invitations, flags, pending deletion requests, the last successful read and an on-demand report visibility check. Broader provider monitoring, student MFA and general email preferences remain future work.

## What exists today

The Profile menu opens the Review centre for admin and security roles. It already has claim and handover tools. Administrators also have recovery analytics, matching quality, moderation, deletion review and audit views. Keep these workflows. The current authentication middleware checks the session, account, role and campus in MongoDB on protected requests.

Staff membership and administrative access are separate. An address in `CAMPUS_STAFF_EMAILS` establishes eligibility for ordinary staff registration. It does not appoint an administrator. The current user model includes student, finder, security and admin roles. Keep existing accounts and memberships compatible.

Account settings already support password changes, reset, email verification, code resend, logout and deletion requests. Push preferences and sounds exist. The mail service also sends staff activation codes when the pilot is enabled.

## Target design for the project owner

Open **Profile → Review centre → Overview**. Use a dedicated `/admin` address for a full-width workspace that reuses the same components, session and Express API. A staff member can bookmark a permitted case or queue. Return sign-ins only to validated internal destinations.

| Navigation | First decision | Actions |
| --- | --- | --- |
| Overview | What needs intervention now? | Review overdue claims, delayed pickups, pending appeals, failed jobs and the last successful service check |
| Recovery | Can the item be returned safely? | Assign claims, compare authorised evidence, request information, schedule handovers and confirm collection |
| People | Does a student need help or a review? | Find a verified account, inspect relevant cases, review restrictions, record an appeal or review a deletion request |
| Staff and access | Who has authority and until when? | Invite, resend, revoke, change role, assign a desk, end access and inspect recent staff actions |
| Moderation | Has campus content been reported? | Review flagged reports, statuses, forum posts and messages already covered by moderation rules |
| Operations | Where did a request fail? | Inspect readiness, mail delivery, storage failures, matching backlog and redacted request IDs |
| Audit | Who changed this record and why? | Filter by actor, action, time, case and outcome. Show a minimal before and after summary |

Use the existing green palette, light and dark themes, Inter and focus styles. Tailwind 4 is already installed through PostCSS and imported in `app/globals.css`. Use utilities for new layout, spacing and responsive states. Reuse existing controls and colour tokens. Avoid a second CSS framework or a wholesale rewrite.

On desktop use a navigation rail, a searchable queue and a detail pane. Keep the selection visible and the actions outside the evidence gallery. On mobile allow one pane at a time with Back restoring filters and position. Use a separate confirmation screen for changes to privileges and accounts. Keep reason, effect, target and cancel visible. Support keyboard dismissal and return focus to the initiating control.

The main outcome is confirmed recovery of unique genuine lost reports published in the selected period. Count each eligible lost report once, exclude samples and confirmed duplicates, and count only reports linked to a confirmed completed handover by the displayed cutoff. Show the fraction and reporting interval, label recent cohorts incomplete, show self-recoveries separately and show “No eligible reports” when the denominator is zero. Keep operational counts separate from this cohort.

## Authority and decisions

| Role | Allowed by default | Boundaries |
| --- | --- | --- |
| Project owner | Provision staff, review access, intervene in escalations, monitor services, review audit history and approve exceptional account decisions | No password viewing, silent impersonation, unrestricted private message browsing or removal of the last owner |
| Administrator | Manage recovery and moderation queues, review student restrictions, resolve appeals and review student deletion requests | Cannot grant privileges, change the owner or decide a case involving their own account |
| Security officer | Review authorised claims, inspect evidence for the case, manage assigned pickup desks and confirm collection | Cannot delete accounts, grant privileges or export student lists |
| Moderator, a later optional assignment | Review reported public content and escalate suspicious behaviour | No ownership evidence, private case browsing, account deletion or staff changes |
| Student, finder or ordinary staff | Manage their own account, reports, claims, handovers and appeals | No management access |

Start with the owner, existing administrators and security officers. Add moderation separately only if needed. Keep the owner as a protected appointment tied to a verified account ID. Preserve current roles during rollout. Use a controlled server command with an explicit campus and verified account ID, a dry run, a unique first-owner constraint and a recorded operator. Never bootstrap from a browser, a public registration field, a default password or a seed account. Document an offline recovery procedure before requiring staff MFA.

Enforce each permission in Express after the existing authentication checks. Scope database queries by university, allowed action and assignment. Omit inaccessible fields from responses. Check the current grant and recent MFA before high-impact changes. Client-side menus improve navigation only. Revoke refresh sessions and invalidate active sessions on suspension, removal or role change. Prevent self-promotion and self-review. Record denied sensitive actions without logging credentials or private evidence.

## Inviting and managing staff

1. The owner enters the staff member’s approved institutional address, name, role, optional pickup desk and access end date. Show exactly what that role permits before sending.
2. Store a pending invitation with the address, role, campus, scope, creator, expiry, delivery state and a digest of a random single-use secret. Limit pending invitations per campus and address. Make retries idempotent and rate-limit resends. A resend invalidates the previous link. Suggested expiry is 24 hours.
3. Send a branded Brevo activation link. Reading a link must not grant access or consume it. A staff member completes an explicit confirmation. Keep the secret out of server logs, analytics, browser storage and referrers. No password is shared with the owner.
4. For an existing account, require sign-in to that exact verified account. A new staff member verifies the invited address and chooses a password. Support staff without a student matric number through the existing staff identity path. Never fabricate a student identity.
5. Require staff MFA enrolment before activating any grant. Prefer authenticator codes with an established library, protected server-side secrets and one-use recovery codes. Consider passkeys later. Email verification alone does not satisfy staff MFA. Require fresh verification to replace factors or make sensitive changes.
6. Atomically verify invitation validity, owner authority, account status, scope and expiry. Activate the grant once, invalidate old sessions and write the audit event. Expired and revoked invites remain unusable even before TTL cleanup. Never grant access on a failed delivery.
7. Staff manage their own name, photo, password, devices and alerts. Role, account state and assigned scope stay under owner control. Removing a staff grant reassigns work and preserves the person’s ordinary account and case history.

## Student intervention and deletion

Use separate actions for **warn**, **temporarily suspend**, **restore**, **escalate**, and **review deletion**. Require a reason, expiry where appropriate, actor and affected user. A suspension disables sign-in and revokes sessions. Give suspended users an appeal path that works without normal sign-in. Notify the student of the outcome without naming informants.

The current deletion endpoint already requires a pending request, prevents self-approval, checks active claims and incomplete handovers, and anonymises the account on approval. Keep those checks. Existing follow-up cleanup uses `Promise.allSettled` without a durable failure record. Before extending deletion powers, record outstanding cleanup work and retry each operation safely. Include private Supabase objects, subscriptions, sessions, belongings and linked records. Preserve only the case and audit history required by an approved retention policy.

For staff-initiated deletion, suspend first if urgent. Record the reason, evidence and notice, allow an appeal, and require a second authorised decision by a different person before irreversible anonymisation. When only one authorised reviewer exists, leave deletion pending. Never allow bulk permanent deletion. Require an institutional review of retention and appeal policy before activation.

## Account settings and notifications

- **Security** includes change password, recovery email verification, MFA, recovery codes, active sessions and sign out everywhere. Reuse current password verification and reset handlers.
- **Email me when** includes possible matches, claim updates, pickup changes, completed returns and a campus digest. Make frequent updates opt-in, deduplicate by event and recipient, and respect preferences at send time. Verification, password reset and critical security notices remain essential.
- **Resend** reuses the current verification flow, server cooldown, limited attempts and generic responses. Keep Brevo SMTP and plain-text alternatives. A second mail provider is optional. No real student email is needed in tests.
- **Connected services** is reserved for separately approved integrations. Keep WhatsApp disabled and omit its button until consent, number verification, provider costs, unlinking and retention are agreed. Do not share phone numbers or ownership evidence.
- **Privacy** keeps profile visibility, chat preferences, device data controls, deletion status and appeals together.

## Implementation sequence and acceptance

1. **Reliability.** Keep startup state and database selection separate from new permissions. Confirm the actual Vercel API destination and Render logs. Test normal, cold, restricted, offline, database-down and wrong-route responses. Never replay a write. Expose only observed states and timestamps to the owner. Use on-demand health checks without keepalive traffic.
2. **Owner and staff foundations.** Add additive, versioned migrations for grants, invitations and factor enrolment. Reuse User, UserSession, AuditEvent and existing campus scoping. Test last-owner protections, invite races, wrong-account acceptance, expiry, revocation, MFA recovery and role changes in an existing session.
3. **People and recovery.** Extend the Review centre with People, Staff and access, search and queue assignment. Check direct API denials for students, security staff and removed staff. Test keyboard and small-screen flows. Never include private evidence in normal search responses.
4. **Account actions and email.** Add durable cleanup and a delivery queue with a unique event key, bounded retries and visible failures. Test concurrent approvals, unfinished claims, partial failure, duplicate mail and appeals using isolated fixtures. Obtain approval before enabling destructive actions.
5. **Rollout.** Enable owner access in an isolated preview first, then a single staff pilot. Disable new management routes with a server flag if needed. Keep the current Review centre and existing accounts usable. Review the audit log before any production rollout.

Keep the current Express service. Following the separation in the [Natours example](https://github.com/jonasschmedtmann/complete-node-bootcamp/tree/master/4-natours/after-section-14), use thin routes for validation and access checks, domain services for state changes and separate mail templates and transports. Preserve CampusFind’s cookie sessions, campus rules and private storage. Suggested additions include `/api/admin/staff/invitations`, `/api/admin/staff/:id/access`, `/api/admin/students/:id/restrictions` and `/api/admin/operations`. Reuse the existing deletion and review endpoints.

The permissions and invitation design follows [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), [MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) and [single-use token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html). The settings groups use the supplied feature list. The referenced PythonAnywhere pages could not be inspected.
