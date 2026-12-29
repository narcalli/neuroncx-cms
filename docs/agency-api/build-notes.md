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
| 2. agencies collection and key checks | Done | see git log |
| 3. submissionFiles and image upload | Done | see git log |
| 4. submissions and its endpoints | Done | see git log |
| 5. Admin review path and draft post creation | Done | see git log |
| 6. Limits, scanning and clean-up | Done | see git log |
| 7. Automatic path from 7.2 | Done | see git log |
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

- 29 Dec 2026: the spec was saved to the repo root from the copy pasted in chat, unchanged.
- 29 Dec 2026: "signed in but not staff" is refused, never treated like a script or job (gate note, Schedule publish).
- 29 Dec 2026: an author can no longer run jobs by hand. Only an admin in person or the scheduler.
- 29 Dec 2026: the staff test for the website's draft preview relies on CMS_PREVIEW_API_KEY being a users key.
- 29 Dec 2026: pnpm test:e2e does not run as configured on the dev machine (global pnpm fails on the pnpmfile, the webServer is only reused when / answers below 400, Playwright's Chromium is not installed). It was run through a temporary config that reuses a corepack pnpm dev server and the installed Chrome. The frontend e2e test expects the Payload template home page and fails on main too.

### Steps 2 and 3 (agencies, key checks, files, topics)

- Plan as agreed: one plugin, src/plugins/agencyContent. The only file in it that imports site code is neuroncx.ts, this site's options (staff rule, admin rule, topics collection, file storage). Another site writes its own.
- s3Storage can be registered twice in 3.84.1. @payloadcms/plugin-cloud-storage says so in utilities/initClientUploads.js ("to use different buckets for different collections"), storage-s3 keeps one S3 client per bucket, and each instance only touches the collections it is given. So submissionFiles is an ordinary upload collection with a second s3Storage on the private bucket. Tested: the second instance adds its handlers and hooks to submissionFiles and leaves media alone.
- Agency keys sign in as `agencies API-Key <key>`, labelled 'api-key' like staff keys. Checked every rule that reads the label (adminInPerson, ownerOrAdminInPerson, the publish check, no-delete-with-key, media update, people-only internal collections, Schedule publish): an agency key is refused by all of them, and staff keys behave as before (tests/int/staffAccess.int.spec.ts).
- Agencies have no password sign-in and no admin screen (access.admin false). Payload signs a key in whatever active and keyExpiresAt say, so withAgency (auth.ts) checks both on every call. A key never reads or changes an agency record, its own included (so it cannot raise its own limit), over REST or GraphQL; /api/agencies/me answers 403.
- Unknown fields answer 400 bad_request with the field names. Missing or bad values answer 422 validation_failed. Spec section 6 names the codes but not which one an unknown field gets.
- File types come from the bytes (PNG, JPEG, WebP, AVIF), never the name or the claimed type; Payload checks again on save. A renamed PNG is stored as a PNG; a renamed SVG, GIF or video is refused with 415.
- Size: a declared Content-Length over 5 MB plus 64 KB is refused before the body is read; a stream that runs past it is cut off; the file itself must be 5 MB or less (413). Payload's own limit is not set, because it would cap media too.
- Stored names are random ids, with the agency's name kept in originalName. Payload adds -1 to a clashing name, which would have told one agency that another had sent a file of that name.
- submissionFiles: staff read (files too, through Payload's file route); nothing is created, changed or deleted through generated routes, except the scan result, which an admin in person may set by hand. Every field the agency sent is fixed.
- With the private bucket's values missing, POST /files answers 503 not_configured and the rest of the CMS starts as usual. Local file storage is allowed only under NODE_ENV=test; the plugin throws at start otherwise.
- @aws-sdk/client-s3 comes with @payloadcms/storage-s3 (3.1046.0, top level in package-lock.json, so Amplify's npm ci installs it). It is not a direct dependency of the CMS; worth declaring the next time dependencies change.
- Tests: tests/int/agencyFiles.int.spec.ts; tests/helpers/routes.ts calls Payload's REST and GraphQL routes in the test process. Payload's `like` matches each word separately, so each test file's temporary records use a one-word prefix of their own (ZZAF, ZZSA).

### Step 4 (submissions and their endpoints)

- One record per agency and reference: the unique index on agency and externalRef. Two identical requests at once both try to create; the index lets one through and the other finds it and answers 200. Tested with two and five at once, and with two different bodies at once (one 201, one 409). The adapter builds indexes when it connects (db-mongodb 3.84.1, autoIndex); the tests wait for them first.
- An exact repeat is recognised before the body is checked again (by a hash of the normalised fields), so a retried request gets 200 even if, say, a topic has gone since. The same reference with other content is 409 whatever the new content.
- PUT only lands while the record is still at the revision and status it was read at. Two resends at once: one 200, the other 409 (the database refuses the second write as a transaction conflict, mapped to 409).
- Text rules: HTML is refused outside code (fenced blocks and inline code are blanked first, so an article can show HTML as code); image links are refused; every link, reference definition and autolink must be https, http, mailto or tel (relative links too are refused). After conversion with the posts editor, the result is checked again for link schemes and for images or blocks.
- bodyMarkdown has its own maxLength (100,000): Payload's default for text fields is 40,000 characters (defaultMaxTextLength), which made a long article fail with a 500 until set.
- Another agency's file, a file that does not exist and a malformed id all get the same "File not found." A file the scan failed is refused at submission. Another agency's article, a missing id and a malformed id all get the same 404 body.
- The list takes page and limit only (other query parameters are 400, so where and sort cannot be passed through).
- A JSON body over 1 MB is 400 bad_request (the spec's 413 is for files).
- Each submission keeps the review settings in force when it arrived (approvalRequired, manualPublishRequired). With approval off it is saved as accepted, ready for the step 7 job.
- internalNotes is never in an agency response: every response in tests/int/agencySubmissions.int.spec.ts is collected and checked at the end.

### Step 5 (admin review, section 7.3)

- The moves are enforced in a beforeChange hook on submissions (review.ts), whatever sent the save: only an admin in person changes the status, only from in_review to changes_requested, rejected or accepted; changes and rejection need feedback; decidedBy and decidedAt are set by the server. Payload applies field access before collection hooks (fields/hooks/beforeValidate, payload 3.84.1), so the hook can set fields nobody may write. The plugin's own writes (resend, publish sync) carry a context marker (context.ts) and skip the hook; a script with no user does not.
- Accepting claims the article first with one atomic MongoDB update (status still in review, no claim held), inside the save's transaction when there is one. Payload's own update finds then writes, so it could not stop two at once. A second accept at once is refused, by the claim or by the database's write conflict. An article that already has a post gets no second one. Accepting needs the MongoDB adapter.
- The accept steps (copy each clean image into media as the admin, convert the Markdown with the posts editor, create the draft) each commit on their own, not inside the save's transaction: a rolled-back transaction would not remove a file already written to storage. If a step fails, the copies made so far are deleted (files included) and the save fails, leaving the article in review. If the save itself fails afterwards, an afterError hook removes the draft and the copies; Payload runs afterError for REST and GraphQL saves (utilities/routeError.js), which is what the admin screen uses.
- This site's mapping (neuroncx.ts): the post gets title, a free slug (the title, or with the article id on the end when taken; posts.slug is unique), content, cover image, topic (categories, one), SEO title, description and image. Media gets the alt text, and the credit as the caption. The licence stays on the agency file.
- Posts get a hidden agencySubmission link, set by the accept steps only. A beforeOperation hook on posts lets only an admin in person (or the automatic job, step 7) publish such a post, unpublish it, save its live version or delete it. Draft saves stay open to editors. Scripts with no user are refused too. Publishing it moves the submission to published with its address (NEXT_PUBLIC_SITE_URL + /posts/slug).
- Media copies in tests go to public/media on disk: the media bucket plugin is off locally (no S3 keys in .env). tests/int/agencyReview.int.spec.ts refuses to run if media ever has a storage adapter.
- Not covered by the guard: restoring an old version of such a post (Payload's restore version operation). Worth a look in review.

### Step 6 (limits, scanning, clean-up, section 8)

- Hourly limit: one counter per agency per clock hour, in MongoDB (agencyUsage), raised with one atomic upsert per call (usage.ts), so every server instance shares it. Over hourlyLimit: 429 rate_limited with Retry-After to the next hour. Every answer carries X-RateLimit-Limit, -Remaining and -Reset. Every agency call counts, refused ones included. agencyUsage is closed to every generated route. Counts older than two days are deleted by the clean-up.
- Per IP address: not in the CMS. Add an AWS WAF rate-based rule in front of the site (Setup below).
- Scanning sits behind a small interface (scanning.ts: FileScanner, one check per file). Only an exact clean, infected or failed answer counts (toScanStatus); a missing answer, an unknown word or a thrown error is pending, never clean. A file still pending after 60 minutes is failed ("the scan did not finish"). Files already failed or infected are refused at submission (step 4) and block accepting (step 5).
- The fake scanner is in tests/helpers/fakeScanner.ts, outside src, so it is never in the build, and is marked testOnly; the plugin refuses to start with a testOnly scanner unless NODE_ENV is 'test'.
- The real scanner: GuardDuty Malware Protection for S3 on the private bucket, with object tagging on. From the AWS GuardDuty user guide, read 29 Dec 2026: each scanned object gets the tag GuardDutyMalwareScanStatus with one of NO_THREATS_FOUND, THREATS_FOUND, UNSUPPORTED, ACCESS_DENIED or FAILED; tagging is optional and must be on before objects are uploaded; results also go to EventBridge (detail-type "GuardDuty Malware Protection Object Scan Result", at least once). The scanner reads the tag with GetObjectTagging: no tag yet is pending, NO_THREATS_FOUND is clean, THREATS_FOUND infected, the other three failed, and any other value failed. Polling the tag was chosen over an EventBridge target, so no new endpoint takes calls from AWS.
- Without AGENCY_SCAN_PROVIDER=guardduty there is no scanner: files stay pending and an admin marks them clean by hand (as the spec says, until scanning is live).
- The plugin refuses to start with requireApproval off and no scanner.
- Two scheduled tasks on the agency queue: agencyScanFiles every 2 minutes (25 files a run) and agencyCleanUp hourly. Payload queues scheduled tasks when the job runner is called (queues/endpoints/run.js), so the existing scheduler call drives them. Note: the scheduler runs one job a minute (limit=1), shared with the knowledge base sync and scheduled publishes.
- Clean-up deletes agency files older than 7 days that no article lists, as cover or among its images, whatever the article's status; deleting the record removes the stored file.
- Found on the way: with any scheduled task, Payload adds a payload-jobs-stats global whose default access lets anyone signed in read and rewrite it. It is now closed to the API (src/access/internalCollections.ts); Payload writes it through the database adapter. A site that installs the plugin must do the same.
- Tests: tests/int/agencyLimits.int.spec.ts. Agencies in the other agency tests get a high hourlyLimit; the scan and clean-up runs in tests are narrowed to their own records, since test files share one database.

### Step 7 (automatic path, sections 7.1 and 7.2)

The plan, as built:

- When the job runs: an afterChange hook on submissions queues agencyProcessSubmission (agency queue) when an article becomes accepted and there is work: no draft yet (approval off, accepted on arrival) or manual publishing off (a draft to publish). With both settings on, no job is ever queued.
- Waiting for scans: if any image is still pending, the job ends and queues itself again in two minutes. It never waits forever: a file still pending after 60 minutes is failed by the scan check (step 6), and the next run rejects the article. If any image is infected or failed, the article is rejected with plain feedback and nothing is created.
- Retries: 5, with exponential backoff from one minute, for errors (a failed copy, the database). onFail runs on every failed attempt in Payload 3.84.1 (queues/errors/handleTaskError.js), so the admins are emailed only when totalTried has reached 5; the article stays accepted.
- No second post: the job uses the same atomic claim as an admin's accept (accepted, no claim held), and does nothing once the article has a post except publish it. Run twice in a row or twice at once: one post (tested).
- Hooks that could block a job with no user, checked: the posts guard from step 5 (lets the job through by a context marker that only processSubmission sets); the API key draft-only rule and the publish check (both look at req.user, none here); the review workflow (publishStatus and unpublish both skip a request with no user, so the job publishes even with the review workflow on: the spec allows this job, and only this job, to publish without an admin); the benchmark gate (posts are not a lifecycle collection, and it skips no-user saves); media upload checks (no user is fine). The posts revalidate hooks still fire, as for any publish.
- Agency switched off while an article waits: the job checks the agency before creating and again before publishing. Off: it stops, leaves the article accepted with an internal note for an admin, and does not queue itself again. Switching the agency back on queues its waiting articles again (afterChange on agencies).
- decidedBy stays empty on the automatic path; decidedAt is set when the draft is made or the article rejected. An article follows the settings it arrived with (approvalRequired and manualPublishRequired on the record).
- The site keeps both settings on (neuroncx.ts sets neither). The plugin refuses to start with requireApproval off and no scanner (step 6).
- The admins are emailed through SES (src/email/ses.ts) at every users record with the admin role.
- Tests: tests/int/agencyAutomatic.int.spec.ts builds the endpoints with each combination and signs the agency in as Payload would (createPayloadRequest), then runs the real job through payload.jobs.run.

### Review fixes (29 Dec 2026)

An independent review (no code changes) found these; each was fixed with a test that failed first, and committed on its own.

1. Publish guard. `?draft=true` with `_status: published` published an agency post for any author or content owner: Payload 3.84.1 saves a draft only when draft is set and the status is not published. The guard now uses Payload's own rule, and covers restoring a version to live (by the version's parent) and deletes. Tested through single and bulk REST, autosave, GraphQL and restore, for an author, a content owner and a staff API key.
2. API keys in linked records. Payload decrypts a key on every read, also when the account is populated into another record, so admin reads of articles and files carried the agency's key, and decidedBy, updatedBy, authors, History, versions and MCP answers carried staff keys. On init the plugin adds a hook to every apiKey field: a linked read (currentDepth 2 or deeper) gets null. GraphQL fetches links as reads of their own, so it never returns a key at all; a direct REST read of the account still does. Checked through REST, GraphQL, versions, History, MCP and the logs.
3. One post per article. A partial unique index on posts.agencySubmission (a plain unique field would be sparse, which still clashes on null), built on init; a failed build is logged and the CMS still starts. The accept steps reuse an existing post. Claims expire after 10 minutes unless renewed; the work holding one renews it before every step. "Finish now" lets an admin finish an accepted article with no post. Resends move the record in one atomic update, so only one of several at once lands, also with transactions off. Note: the test database had two posts for one article, left by the review's own forced-failure probe; they were removed before the index could be built.
4. Scan results. The stored file cannot be replaced on update. Infected is final. A hand change to clean needs a reason; every hand change records who and when (server-written). With a scanner set up, no hand changes.
5. Portability. payload-jobs-stats is closed by the plugin on init (moved out of src/access/internalCollections.ts); restore to live is in the plugin's guard. Tested on a Payload config with only the plugin and none of this site's rules, on its own database.
6. Copied images. Media copied on accept is held (agencyHeldFor): for anyone but staff, media read access adds "not held", which also covers lists, reads by id, GraphQL and Payload's file route. Publishing the post (by an admin, the job or Finish now) releases them. The link on posts is staff-only.
   - Would a public S3 bucket bypass this? Yes. The hold works only while files are served through Payload. If the media bucket allowed public reads, a held image's object would be readable at its S3 address (and next.config.ts allows direct S3 image addresses). In local development, media is stored in public/media, which Next serves directly at /media/<file>, so there too the file is reachable by address. Keep the media bucket private (no public policy, Block Public Access on) and serve files through /api/media/file.
7. Image placement. A line holding only {{image:FILE_ID}} becomes the site's image block (here the posts Media block) at that point, pointing at the copy in media. The file must be in images; any other marker, a file placed twice, or a marker not alone on its line is 422. With manual publishing off, every listed image must be placed or be the cover.
8. Text and files. HTML in any form (no space after the tag name, no closing bracket) is refused; any "![" is refused; fenced code blocks are refused with a clear 422 (the posts editor has none, so their text became paragraphs); the unsafe-link message names the whole link; a corrupt image with the right first bytes answers 415 (decoded with sharp before it is stored); an exact repeat is checked for unknown fields; JSON over 1 MB answers 413 request_too_large.

Accepted, not fixed (review problem 7): the hourly limit counts per clock hour, so up to twice the limit can pass around the turn of an hour. Accepted for version 1.

### Before release (29 Dec 2026)

- Both settings off, through the whole app: payload.config.ts now exports buildSiteConfig(agency) and src/plugins/index.ts sitePlugins(agency), so tests/int/agencyBothOffApp.int.spec.ts runs this site with both settings off through Payload's real routes and job runner (hourly limit, expired and switched-off keys included). The site's own config is unchanged: both settings on.
- Unpublishing: when an admin unpublishes an agency post, the article goes back to accepted with publishedUrl null (that is what the agency sees), and each copied image is hidden again unless other published content uses it. Media keeps agencyHeldFor for good and a separate agencyHidden flag. "Used elsewhere" is read from MongoDB over every content collection's live records and every global (upload and relationship fields at any depth; rich text upload nodes and block fields two levels down). A draft save leaves the live record as it was, so it is not taken for an unpublish.
- publishedUrl: from NEXT_PUBLIC_SITE_URL (the public website address the CMS already uses for preview and revalidation). In production the plugin gives out only https on a public host; anything else is null, with an error logged. The test for this was written before the code but only run after it, so it was not seen failing first.
- Env names: every name read in src and next.config.ts was compared with this file and the amplify.yml allowlist. NCX_SYNC_BUDGET_MS was missing from the allowlist (added). RAG_DEBUG_SHEET is local only and stays off it. scripts/check-env.mjs reports each name as set or missing (never a value); the Amplify build prints its report for what reaches the CMS.
- Direct S3 addresses: none in use. All 1,197 stored media addresses (99 records) are /api/media/file ones and the website's home page loads images through the CMS (read-only GETs, 29 Dec 2026). The S3 host in both next.config.ts files is allowed but unused. A private media bucket breaks nothing in the CMS or the website; only outside links straight to S3 objects would.
- Release steps, the values that must match, AWS and EventBridge checks, the duplicate post check, undo and the after-deploy checklist: docs/agency-api/release.md.

## Env values needed

| Name | Where it is set | Purpose |
|---|---|---|
| ENQUIRY_SECRET | Amplify (CMS) and Netlify (website), same value; also both local .env files | The website's contact form proves it is the website. Enquiries are refused while it is unset. |
| CRON_SECRET | Amplify (CMS), and the EventBridge connection header | The scheduler runs jobs with `Authorization: Bearer <CRON_SECRET>`. Unset or empty: scheduled publishes and the knowledge base sync stop. |
| WA_API_KEY | Amplify (CMS), optional | /api/wa for the WhatsApp bot. Now on the amplify.yml allowlist. |
| CMS_PREVIEW_API_KEY | Netlify (website) | Draft preview. Must be the API key of a users record. |
| AGENCY_FILES_BUCKET | Amplify (CMS); allowlisted as AGENCY_FILES_* | The private bucket for agency images. All four AGENCY_FILES_ values must be set, or POST /files answers 503. |
| AGENCY_FILES_REGION | Amplify (CMS) | That bucket's region. |
| AGENCY_FILES_ACCESS_KEY_ID | Amplify (CMS) | An IAM key that can read, write and delete objects in that bucket only. |
| AGENCY_FILES_SECRET_ACCESS_KEY | Amplify (CMS) | Its secret. |
| NEXT_PUBLIC_SITE_URL | Amplify (CMS), allowlisted as NEXT_PUBLIC_* | The public website address: preview, revalidation and the address agencies are given. Must be public https in production. Same as Netlify NEXT_PUBLIC_SERVER_URL. |
| NCX_SYNC_BUDGET_MS | Amplify (CMS), optional | Knowledge base sync time per job. Now on the allowlist. |
| AGENCY_SCAN_PROVIDER | Amplify (CMS); allowlisted as AGENCY_* | Set to guardduty once GuardDuty protects the private bucket. Unset: no scanner, an admin marks files clean. |

## Setup I must do by hand

- Set ENQUIRY_SECRET in Amplify and Netlify (same value) before deploying section 4, and in both local .env files.
- Set CRON_SECRET in Amplify to a non-empty value, and check the EventBridge connection sends exactly `Bearer <CRON_SECRET>`.
- Set WA_API_KEY in Amplify if /api/wa should work.
- Confirm CMS_PREVIEW_API_KEY on Netlify belongs to a users record.
- Create the private bucket for agency files: Block Public Access on, no public policy, default encryption on. Not the media bucket.
- Create an IAM user (or role) for it with s3:PutObject, s3:GetObject, s3:DeleteObject and s3:GetObjectTagging on that bucket only, and set the four AGENCY_FILES_ values in Amplify.
- GuardDuty Malware Protection for S3 on the private bucket, before agencies upload anything:
  1. Create the protection plan's IAM role: trusted by malware-protection-plan.guardduty.amazonaws.com, with the bucket permissions in the AWS guide (EventBridge managed rule, s3:GetObject and GetObjectVersion, s3:PutObjectTagging, GetObjectTagging and the Version forms, bucket notification, the validation object, ListBucket; KMS decrypt only if the bucket uses SSE-KMS).
  2. In GuardDuty (same Region as the bucket), enable Malware Protection for S3 for the bucket, whole bucket (no prefixes), with tagging of scanned objects ON. It can be used without enabling the rest of GuardDuty (then no findings, but tags and events still work).
  3. Set AGENCY_SCAN_PROVIDER=guardduty in Amplify.
  4. Optional: a bucket policy that denies s3:GetObject unless the tag is NO_THREATS_FOUND, with an exception for the GuardDuty role and the CMS key (AWS's tag-based access example).
- Likely cost (aws.amazon.com/guardduty/pricing, read 29 Dec 2026): US East (N. Virginia) $0.09 per GB scanned and $0.215 per 1,000 objects evaluated (the second from the page's worked example). Free each month: 1,000 objects and 1 GB. The page did not list ap-south-1; check the AWS Pricing Calculator. S3 object tagging, S3 requests and EventBridge are billed separately and are not in the free tier. For scale: 2,000 images a month at 2 MB each is about 4 GB and 2,000 objects, roughly $0.27 + $0.22 = about $0.50 a month in US East after the free tier.
- Per IP limit: an AWS WAF rate-based rule on /api/v1/agency/* in front of the CMS (Amplify supports WAF). The CMS only limits per agency key.
- Make sure the scheduler (EventBridge) is live and calls /api/payload-jobs/run?allQueues=true: scans, clean-up and automatic publishing depend on it. With limit=1 it runs one job a minute across all queues; with approval off and many articles, raise it or add a second call for the agency queue (queue=agency).
- For the admin email when the job gives up: SES_FROM_ADDRESS (and SES keys) must be set, as for the review emails.
