# Architecture decisions

## ADR-001 — Use the revised master prompt as the product brief

**Date:** 2026-11-23  
**Status:** Accepted

The revised `CampusFind Master Build Prompt.md` is longer and adds the current
identity, student-type and settings requirements. It supersedes the earlier
`CampusFind Master Build Prompt (2).md` where they differ.

The existing application remains a University of Ibadan single-workspace
application. Completed recovery-workflow features will be extended rather than
rewritten.

### Identity policy

The confirmed policy accepts exact `ui.edu.ng` and `dlc.ui.edu.ng` domains. DLC
accounts derive and lock their matric number from the email prefix. Regular
accounts provide a matric number which is marked for private administrative
review. Legacy `stu.ui.edu.ng` student accounts are no longer eligible after the
migration and must be handled through the University support process.

## ADR-002 — Keep private API-managed object storage for the current core flow

**Date:** 2026-11-23  
**Status:** Accepted for Phase 1

The API already validates uploads, normalizes images, stores private object keys,
releases abandoned files, and gives public reports short-lived media redirects.
The matching worker uses the same private objects. Replacing this with a new
provider would interrupt a working security boundary without improving the core
workflow.

Phase 1 will keep this design and improve its client flow, test coverage and
documentation. A storage-provider migration can be assessed later only if the
deployment platform makes the current S3-compatible contract unsuitable.

## ADR-003 — Remove the unused Vinext deployment path

**Date:** 2026-11-23  
**Status:** Accepted

The repository is a Next.js application and every supported script uses Next.js
or Express. The Cloudflare/Vinext worker, Vite config, ChatGPT header-auth helper
and supporting shell scripts had no imports or package scripts that referenced
them. They created a competing deployment story and unnecessary development
dependencies.

They are removed in favour of the existing Next.js/Vercel frontend and Express
API deployment path. The MinIO storage smoke-test helper remains because it is
specific to CampusFind's supported storage contract.

## ADR-004 — Upgrade audited runtime dependencies

**Date:** 2026-11-23  
**Status:** Accepted

The production audit initially found critical and high issues in Next.js and
several server dependencies. Standard compatible updates removed most findings.
The remaining inherited Next.js findings required the supported upgrade from
16.2.6 to 16.4.6. The project now uses Next.js and its ESLint config at 16.4.6;
the production dependency audit reports zero vulnerabilities.
