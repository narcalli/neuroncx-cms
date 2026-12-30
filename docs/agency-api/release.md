# Release: staff-only access and the agency content API

What goes live, what to set first, how to deploy, how to check it, and how to undo it. Names only: no value appears here.

- **Code:** branch `feat/agency-content-api` (it contains `fix/staff-only-access`).
- **CMS:** AWS Amplify, app `duebzy83yxxuo`, branch `main`.
- **Website:** Netlify, neuroncx.ai.
- **Agency settings:** NeuronCx goes live with `requireApproval` and `requireManualPublish` both on. They are set in code (`src/plugins/agencyContent/neuroncx.ts` sets neither, so both stay on), not by an environment value. With both on:
  - every agency article waits for an admin to accept it;
  - every draft waits for an admin to publish it;
  - no automatic job is queued.

## 1. What changes

- **Staff only:** "signed in" now means a CMS user. Any other account gets what a visitor gets.
- **Running jobs** needs an admin in person, or the scheduler with `CRON_SECRET`.
- **Contact form:** enquiries are refused while `ENQUIRY_SECRET` is unset.
- **Agency content API** at `/api/v1/agency/*`:
  - agencies, files, articles, review, publishing;
  - limits, scanning and clean-up.
- **API keys** never come back through a linked record. GraphQL never returns a key. A direct REST read of an account still does.
- **New collections:**
  - Contributor list, External files, External articles (admin names; the collection slugs are agencies, submissionFiles, submissions);
  - a hidden call counter (`agencyUsage`).
- **New fields:**
  - posts: `agencySubmission`;
  - media: `agencyHeldFor`, `agencyHidden`.
- **Database:**
  - MongoDB needs no migration;
  - indexes are built when the CMS starts, including a unique one on `posts.agencySubmission` that covers only posts that have a link.

## 2. Values to set (names only)

Run `node --env-file=.env scripts/check-env.mjs` (add `--production` on a production copy) to see each name as set or missing. The Amplify build prints the same report for what reaches the CMS.

### Amplify (CMS)

Required:

| Name | Purpose | Must match |
|---|---|---|
| `DATABASE_URL` | MongoDB | |
| `PAYLOAD_SECRET` | Sessions, encrypted API keys | Unchanged: changing it invalidates every API key |
| `NEXT_PUBLIC_SERVER_URL` | The CMS address | Netlify `NEXT_PUBLIC_PAYLOAD_URL` (and `CMS_URL` if set) |
| `NEXT_PUBLIC_SITE_URL` | The public website address: preview, revalidation, the address agencies are given. Must be https and public; in production a localhost or http value gives agencies no address | Netlify `NEXT_PUBLIC_SERVER_URL` |
| `PREVIEW_SECRET` | Draft preview links | Netlify `PREVIEW_SECRET` |
| `REVALIDATE_SECRET` | Website cache clearing | Netlify `REVALIDATE_SECRET` |
| `CRON_SECRET` | The scheduler runs jobs with it. Unset or empty: every scheduler call is refused | The EventBridge connection header, `Authorization: Bearer <CRON_SECRET>` |
| `ENQUIRY_SECRET` | The contact form. Unset: every enquiry is refused | Netlify `ENQUIRY_SECRET` |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Media bucket | |
| `SES_FROM_ADDRESS`, `SES_TO_ADDRESS` | Enquiry, review and agency emails | |
| `NCX_LEAD_URL`, `NCX_LEAD_TOKEN` | Enquiries become NCX leads | |
| `NCX_SYNC_URL`, `NCX_SYNC_KEY`, `NCX_SITE_URL` | Knowledge base sync | `NCX_SYNC_KEY` = the backend's `CMS_SYNC_KEY` |
| `WA_API_KEY` | WhatsApp menus (`/api/wa`) | The key the WhatsApp workflow sends |
| `AGENCY_FILES_BUCKET`, `AGENCY_FILES_REGION`, `AGENCY_FILES_ACCESS_KEY_ID`, `AGENCY_FILES_SECRET_ACCESS_KEY` | The private bucket for agency images. Unset: image uploads answer 503 and everything else works | |

Optional:

| Name | Purpose |
|---|---|
| `AGENCY_SCAN_PROVIDER` | `guardduty` once GuardDuty protects the private bucket (section 3). Until then an admin marks files clean, with a reason |
| `SES_REGION`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY` | Fall back to the S3 values when unset. A separate SES key is better |
| `NCX_SYNC_BUDGET_MS` | Time per sync job; has a default |

Must not be set in production: `RAG_DEBUG_SHEET`.

Only allowlisted names reach the CMS (`amplify.yml`, the `env | grep` line). Every name above is on it. A new name has to be added there too.

### Netlify (website)

| Name | Purpose | Must match |
|---|---|---|
| `NEXT_PUBLIC_SERVER_URL` | The website address | Amplify `NEXT_PUBLIC_SITE_URL` |
| `NEXT_PUBLIC_PAYLOAD_URL` | The CMS address | Amplify `NEXT_PUBLIC_SERVER_URL` |
| `CMS_URL` (optional) | The CMS address on the server; wins when set | Amplify `NEXT_PUBLIC_SERVER_URL` |
| `CMS_PREVIEW_API_KEY` | Draft preview. Must be the API key of a users record; any other key now gets published content only | A users record's key |
| `PREVIEW_SECRET`, `REVALIDATE_SECRET`, `ENQUIRY_SECRET` | See above | Amplify, same names |
| `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Contact form bot check | The pair from one Turnstile widget |
| `NEXT_PUBLIC_GA_ID` (optional) | Analytics | |
| `S3_REGION` (optional) | Lets the image optimiser fetch from S3 directly. No stored image uses it (section 4) | |

Check: `node scripts/check-env.mjs --site=website --env-file=<the website's .env>`.

### Local files (`neuroncx-cms/.env`, `neuroncx-website/.env`)

- `ENQUIRY_SECRET` in both files, the same value. Without it the local contact form is refused.
- `PREVIEW_SECRET` and `REVALIDATE_SECRET` the same in both.
- CMS `NEXT_PUBLIC_SITE_URL` = website `NEXT_PUBLIC_SERVER_URL`.
- Website `NEXT_PUBLIC_PAYLOAD_URL` = CMS `NEXT_PUBLIC_SERVER_URL`.
- Leave the `AGENCY_FILES_` values unset locally unless you have a dev bucket. Image uploads then answer 503, and tests always use local disk.
- Compare without showing values: in `neuroncx-cms`, run `node --env-file=.env scripts/check-env.mjs --match=../neuroncx-website/.env`. It answers `same` or `DIFFERENT` for each pair.

## 3. AWS setup

- **The private bucket for agency images:**
  - a new bucket, not the media bucket;
  - Block Public Access on, no public policy, default encryption on;
  - an IAM user or role allowed `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` and `s3:GetObjectTagging` on that bucket only;
  - set the four `AGENCY_FILES_` values.
- **GuardDuty Malware Protection for S3** (optional while approval is on; required before approval can be turned off):
  1. Create the protection plan's role, trusted by `malware-protection-plan.guardduty.amazonaws.com`, with the bucket permissions in the AWS guide.
  2. In the bucket's Region, enable Malware Protection for S3 on the whole bucket, with tagging of scanned objects on. Tagging must be on before files arrive.
  3. Set `AGENCY_SCAN_PROVIDER` to `guardduty`. Once it is set, scan results can no longer be changed by hand.
- **Cost** (AWS pricing page, read 29 Dec 2026, US East):
  - $0.09 per GB scanned, and $0.215 per 1,000 objects;
  - 1 GB and 1,000 objects free each month;
  - Mumbai was not listed: check the AWS Pricing Calculator;
  - S3 tagging, S3 requests and EventBridge are billed separately.
- **The media bucket:** check its policy. Stored images are all served through the CMS (section 4), so it can be private. Hidden agency images are only hidden while files go through the CMS.
- **Per IP limit:** an AWS WAF rate-based rule on `/api/v1/agency/*` in front of the CMS. The CMS only limits per agency key.

## 4. Direct S3 addresses

Checked 29 Dec 2026 with read-only GET requests:
- Every one of the 99 media records' 1,197 addresses (originals and sizes) is a `/api/media/file/...` address on the CMS. None points at S3.
- The website's home page loads every image through the CMS, and through Next's optimiser from the CMS.

Code that allows S3 addresses, all unused by stored data:
- CMS `next.config.ts`: `images.remotePatterns` includes `s3.<S3_REGION>.amazonaws.com`.
- Website `next.config.ts`: the same pattern.
- Website `src/utilities/media.ts` and `src/blocks/ProductSuite/Component.tsx` count the S3 host as resizable.

If the media bucket became private, nothing in the CMS or the website would break: the CMS reads objects with its own key. What could break is anything outside them that links straight to an S3 object (an old email, a social post, another site, a bookmark); those links would get 403. Neither the WhatsApp menus nor the knowledge base sync send image addresses.

## 5. EventBridge checks (before deploying)

- [ ] The rule exists, is enabled, and runs every minute.
- [ ] Its target is an API destination for `GET <CMS address>/api/payload-jobs/run?allQueues=true&limit=1`.
- [ ] Its connection sends the header `Authorization` with `Bearer ` followed by `CRON_SECRET`, the same value as in Amplify.
- [ ] CloudWatch for the rule: `Invocations` rising, `FailedInvocations` at 0. After the deploy, a wrong secret shows as 401 responses on the API destination.
- [ ] Capacity: `limit=1` runs one job a minute across all queues. This release adds two scheduled tasks (the scan check every 2 minutes, and clean-up hourly). With both settings on, no other agency jobs are queued, so `limit=1` is enough for the trial. Raise it before turning approval off with many agencies.

## 6. Duplicate post check

One agency article must never have two posts. The CMS enforces this with a unique index built at start-up. If existing posts broke the rule, the index could not be built: the CMS still starts and logs "could not build the one-post-per-article index on posts".

- **Before the deploy:** nothing to find, because no post has `agencySubmission` before this release.
- **After the deploy:** in the CMS logs (Amplify, Hosting compute logs), search for `one-post-per-article`. It should not appear.
- **Any time** (read-only, in Atlas Data Explorer or mongosh, on the `posts` collection):

  ```js
  db.posts.aggregate([
    { $match: { agencySubmission: { $type: 'objectId' } } },
    { $group: { _id: '$agencySubmission', posts: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { posts: { $gt: 1 } } },
  ])
  ```

  No results means no duplicates. To confirm the index exists, run `db.posts.getIndexes()` and look for `agencySubmission_one_post`.

## 7. Merge and deploy

Each step waits for the one before. The order matters for the contact form and the scheduler.

1. **Website first.** Set `ENQUIRY_SECRET` in Netlify and redeploy the website. It sends the secret once it is set; today's CMS accepts enquiries either way.
2. **Amplify values.**
   - Set or confirm every required name in section 2. `ENQUIRY_SECRET` and `CRON_SECRET` must not be empty.
   - Confirm `CMS_PREVIEW_API_KEY` on Netlify belongs to a users record.
3. **EventBridge.** Run the checks in section 5.
4. **Merge.** From `feat/agency-content-api`, run `corepack pnpm test:int`, the type check and lint; all must pass. Then merge into `main` with a merge commit (`git merge --no-ff feat/agency-content-api`). Do not commit `pnpm-lock.yaml`.
5. **Deploy.** Push `main`. Amplify builds the CMS; the website needs no new code.
   - In the build log, read the environment report printed before `npm run build`. Every required name should say `set`, with no address flagged.
   - If Netlify skips a build, push an empty commit to retrigger it.
6. **After the deploy:** run the checklist in section 9.

## 8. Undo

- **Code:**
  - revert the merge on `main` (`git revert -m 1 <merge commit>`) and push; Amplify redeploys the previous code;
  - the values set in Amplify and Netlify can stay, as the old code ignores the new ones.
- **Before reverting**, if any agency article is accepted but not published, delete its draft post and the images copied for it (media with `agencyHeldFor` set). The old code has no "hidden" rule, so those images would become public.
- **Data left behind:**
  - the new collections, the `agencySubmission` field on posts and the `agencyHeldFor` / `agencyHidden` fields on media are ignored by the old code;
  - the `agencySubmission_one_post` index only covers posts that have a link, so it is harmless;
  - nothing needs to be dropped to undo.
- **Undoing one value without reverting:**
  - clearing `AGENCY_FILES_` turns image uploads off (503);
  - clearing `AGENCY_SCAN_PROVIDER` turns the scanner off;
  - switching an agency off in the CMS refuses its key at once.

## 9. After-deploy checklist

Use the live site and CMS. Remove anything you create once you are done.

- [ ] **Contact form:** send an enquiry from neuroncx.ai. It arrives in the CMS (Enquiries), the email arrives, and the NCX lead is created. A request straight to `/api/enquiries` without the website is refused.
- [ ] **Staff sign-in:**
  - an admin and an author sign in to the admin;
  - an author can edit a draft;
  - the External contributor group shows Contributor list, External files and External articles to admins.
- [ ] **Draft preview:** open Preview on a page with an unpublished change. The website shows the draft.
- [ ] **Scheduled publish:** schedule a test draft to publish 2 minutes ahead. Within a few minutes of that time it is live. This shows the scheduler and `CRON_SECRET` work.
- [ ] **Knowledge base sync:**
  - publish a small change to an integration;
  - within a few minutes NCX post contents shows the new sync, and the job list has no errors;
  - restore the change afterwards.
- [ ] **WhatsApp menus:** call `/api/wa/<collection>` with the header `x-api-key` set to `WA_API_KEY`. It answers 200 with the menu (a wrong key answers 401).
- [ ] **Existing images:**
  - pages and articles on the website show their images;
  - the media list in the admin opens;
  - one old file address (`/api/media/file/...`) opens without signing in.
- [ ] **One test article:**
  1. As an admin, create an agency (External contributor, Contributor list) with an API key and an expiry tomorrow.
  2. `GET /api/v1/agency/topics` with `Authorization: agencies API-Key <key>` answers 200.
  3. `POST /api/v1/agency/files` with a small PNG answers 201 with `scanStatus: pending`. If the bucket values are not set yet, it answers 503 and you skip the image.
  4. `POST /api/v1/agency/submissions` with an article answers 201 with `status: in_review`.
  5. In the admin, mark the file clean with a reason, then set the article to Accepted. A draft post appears with the image placed, and the image is not visible to visitors (open its file address signed out).
  6. Publish the draft as an admin. `GET /api/v1/agency/submissions/<id>` shows `published` and a `https://neuroncx.ai/posts/...` address, never localhost.
  7. Unpublish it. The agency sees `accepted` and no address, and the image is hidden again.
  8. Clean up: delete the draft post (as an admin), its images, the article, the agency file and the agency.
- [ ] **Logs:** no `one-post-per-article` error, and no "not a public https address" error.
