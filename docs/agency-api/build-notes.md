# Agency content API: build notes

Working notes for building agency-content-api-spec.md. Updated every session.

## Standing rules

- The spec is agency-content-api-spec.md. If it conflicts with the code, ask.
- Work only on feat/agency-content-api. Never merge to main, deploy or change AWS.
- Keep the feature inside src/plugins/agencyContent.
- Check Payload behaviour in the installed version, not from memory.
- Never edit .env files or print secret values. Tests use dummy values and local test storage.
- Show a short plan and wait for approval, then build, test and commit each step separately.
- Finish only when the full integration suite, type check and lint pass.

## Progress

| Step (spec section 10) | State | Commit |
|---|---|---|
| 1. Section 4 fixes, with tests | Done on fix/staff-only-access, carried into this branch | 6e3e07a |
| 2. agencies collection and key checks | Not started | |
| 3. submissionFiles and image upload | Not started | |
| 4. submissions and its endpoints | Not started | |
| 5. Admin review path and draft post creation | Not started | |
| 6. Limits, scanning and clean-up | Not started | |
| 7. Automatic path from 7.2 | Not started | |
| 8. Trial on the NeuronCx site with one agency | Not started (needs a deploy) | |
| 9. Audit the client's project, then install there | Not started | |

Section 4, as built:

- Staff means a users record: a person, a staff API key or an MCP request (src/access/staff.ts). Any other auth collection gets what a visitor gets.
- readVersions and unlock are staff only wherever a collection sets none (src/plugins/staffOnlyDefaults.ts). Payload 3.84.1 otherwise opens both to anyone signed in.
- Running jobs needs an admin in person or `Bearer <CRON_SECRET>`, compared as hashes and refused when the secret is unset or empty (src/access/jobsRun.ts). Queue and cancel need staff. Hooks and scheduled publishes queue with access overridden, so they are unaffected.
- The benchmark gate note and Schedule publish keep three cases apart: nobody signed in behaves as before, staff behave as before, other accounts are refused.
- Enquiries are refused while ENQUIRY_SECRET is unset.
- Tests: tests/int/staffAccess.int.spec.ts and the "accounts outside users" part of tests/int/accessMatrix.int.spec.ts.

## Decisions

- 28 Dec 2026: the spec was saved to the repo root from the copy pasted in chat, unchanged.
- 29 Dec 2026: "signed in but not staff" is refused, never treated like a script or job (gate note, Schedule publish).
- 29 Dec 2026: an author can no longer run jobs by hand. Only an admin in person or the scheduler.
- 29 Dec 2026: the staff test for the website's draft preview relies on CMS_PREVIEW_API_KEY being a users key.
- 29 Dec 2026: pnpm test:e2e does not run as configured on the dev machine (global pnpm fails on the pnpmfile, the webServer is only reused when / answers below 400, Playwright's Chromium is not installed). It was run through a temporary config that reuses a corepack pnpm dev server and the installed Chrome. The frontend e2e test expects the Payload template home page and fails on main too.

## Env values needed

| Name | Where it is set | Purpose |
|---|---|---|
| ENQUIRY_SECRET | Amplify (CMS) and Netlify (website), same value; also both local .env files | The website's contact form proves it is the website. Enquiries are refused while it is unset. |
| CRON_SECRET | Amplify (CMS), and the EventBridge connection header | The scheduler runs jobs with `Authorization: Bearer <CRON_SECRET>`. Unset or empty: scheduled publishes and the knowledge base sync stop. |
| WA_API_KEY | Amplify (CMS), optional | /api/wa for the WhatsApp bot. Now on the amplify.yml allowlist. |
| CMS_PREVIEW_API_KEY | Netlify (website) | Draft preview. Must be the API key of a users record. |

## Setup I must do by hand

- Set ENQUIRY_SECRET in Amplify and Netlify (same value) before deploying section 4, and in both local .env files.
- Set CRON_SECRET in Amplify to a non-empty value, and check the EventBridge connection sends exactly `Bearer <CRON_SECRET>`.
- Set WA_API_KEY in Amplify if /api/wa should work.
- Confirm CMS_PREVIEW_API_KEY on Netlify belongs to a users record.
