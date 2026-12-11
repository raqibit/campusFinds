# Changelog

## Unreleased

- Refreshed University of Ibadan branding, navigation, the welcome tour and
  forum, and added light, dim and dark themes.
- Added campus-email profiles with avatar unlocks, report points and account
  deletion requests reviewed by administrators. Removed Google sign-in.
- Added connection recovery, local report drafts and safe retries for report
  publication. Local development can store report photos in MongoDB.
- Added campus map filters, private claim verification, live case chat,
  administrator report moderation and matching calibration tools.
- Added report editing with photo replacement, conflict checks and refreshed
  matching, plus a shared University of Ibadan landmark directory.
- Added participant-only recovery cases with progress, next actions and
  handover details.
- Added alert preferences and opt-in Web Push with generic lock-screen text.
- Added account name editing and authenticated password changes, with old
  sessions revoked after a password change.
- Preserved the originating report list on Back and added campus landmark
  autocomplete, clearer report status and Browse loading states.
- Added a Home forum posting shortcut and improved school email guidance,
  onboarding fallbacks, toast placement and small-screen readability.
- Required explicit publication for lost and found reports and restored
  password-reset code delivery.
- Paginated report history and alerts, based unread counts on the API, and
  refreshed Home and account activity after report changes.
- Added the Other category, named the report detail back button for assistive
  technology, and brought the rendering and storage smoke tests up to date.
- Restored staff downloads of stored claim evidence while retaining the
  claimant ownership check.
- Split the client into feature modules for reports, recovery, alerts, account
  and staff review.
- Added a visible photo-upload section for both lost and found reports.
- Hardened campus email verification.
- Added frontend security headers and removed the Next.js powered-by header.
- Added a Phase 0 plan, architecture decisions, API reference and architecture
  documentation.
- Added GitHub Actions verification for linting, typechecking, server build,
  tests and production build.
- Removed unused Vinext/Cloudflare template deployment files and dependencies.
- Updated production dependencies, including Next.js 16.4.6, resolving the
  audited high and critical vulnerability set.
