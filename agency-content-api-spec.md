# Agency Content API: build spec (version 1)

Repo: `neuroncx-cms`. Payload 3.84.1, MongoDB, S3, AWS Amplify.

Based on the code audit of 28 Dec 2026. The code below is a starting point and has not been run against the repo. Check it against the installed Payload version before merging.

## 1. Scope

**In version 1**

- Articles only, turned into draft `posts`
- Text sent as Markdown, plus images
- One API key per agency
- Status lookup by the agency
- Admin approval and publishing, each of which can be switched on or off per site

**Not in version 1**

- Video, status webhooks, files over 5 MB, agency sign-in to the admin, other content types

## 2. Decisions

**Decided**

- The feature is for the Dayananda Sagar University (DSU) site. The NeuronCx site is the trial.
- Two site settings control review: `requireApproval` and `requireManualPublish`. Both default to on.
- DSU runs with both off. Articles are accepted on arrival and published automatically once their images pass the scan.
- When approval is on, the admin is responsible for any other sign-off an article needs.
- Agencies must never see each other's work. This covers submissions, files, feedback, error messages and counts.
- Agencies use the API only. They get no sign-in to the Payload admin.
- Agencies check status by calling the API. Webhooks wait for phase 2.

**Build it so it can move**

- Put everything in one local Payload plugin, for example `src/plugins/agencyContent/`.
- Pass in anything specific to a site: target collection, editor config, topics collection, admin rule, bucket and limits.
- Do not import NeuronCx-only code, such as NCX sync or page blocks, into the plugin.
- The client gets its own Payload project, database, buckets and agency keys. Never put client content in the NeuronCx CMS.
- Run the same code audit on the client's project before installing. The section 4 fixes are specific to each repo.

## 3. How it works

1. The agency uploads images and gets file IDs.
2. The agency sends the article with those IDs and its own reference.
3. The entry waits in `submissions`. Nothing is public.
4. If `requireApproval` is on, an admin accepts it, asks for changes or rejects it. If off, it is accepted on arrival.
5. Once accepted and scanned, a draft post is created and the images are copied into `media`.
6. If `requireManualPublish` is on, an admin publishes the draft. If off, the system publishes it.

Agency keys get no direct access to any collection. They can only use the endpoints in section 6.

## 4. Fix these first

### 4.1 Signed-in checks (blocks everything else)

`src/access/authenticated.ts` accepts any signed-in user, including API keys. Once `agencies` is an auth collection, an agency key would pass that check too. It could then create and edit most content, and read drafts.

```ts
import type { PayloadRequest } from 'payload'

export const isStaff = (req: PayloadRequest): boolean =>
  req.user?.collection === 'users'

export const isAgency = (req: PayloadRequest): boolean =>
  req.user?.collection === 'agencies'
```

- Make `authenticated` use `isStaff`.
- Do the same in every "signed in or published" read rule.
- Search for `Boolean(req.user)`, `!!req.user`, `if (req.user)` and `if (!req.user)`. Fix access rules, custom endpoints, hooks and plugin settings.
- Restrict `/api/payload-jobs/run` to staff admins or `CRON_SECRET`.
- Confirm the MCP plugin's own key collection still works after the change.

### 4.2 Other fixes

- Refuse enquiries when `ENQUIRY_SECRET` is unset (`Enquiries.ts:112-118`).
- Compare `CRON_SECRET` with a timing-safe check.
- Add any new environment names to the allowlist in `amplify.yml`. `WA_API_KEY` is missing from it today, so check whether `/api/wa` works in production.

## 5. Collections

### 5.1 `agencies`

```ts
import type { CollectionConfig } from 'payload'

export const Agencies: CollectionConfig = {
  slug: 'agencies',
  auth: { useAPIKey: true, disableLocalStrategy: true },
  admin: { useAsTitle: 'name' },
  access: {
    create: adminInPerson,
    read: adminInPerson,
    update: adminInPerson,
    delete: adminInPerson,
  },
  fields: [
    { name: 'name', type: 'text', required: true, unique: true },
    { name: 'contactEmail', type: 'email', required: true },
    { name: 'active', type: 'checkbox', defaultValue: true },
    { name: 'keyExpiresAt', type: 'date', required: true },
    { name: 'hourlyLimit', type: 'number', defaultValue: 60, min: 1 },
  ],
}
```

`adminInPerson` stands for the repo's existing "admin in person" rule. Payload does not expire keys, so our endpoints check `active` and `keyExpiresAt` on every call.

### 5.2 `submissionFiles`

This is a separate upload collection because `media` is readable by anyone as soon as a file is created.

| Setting | Value |
|---|---|
| Storage | Separate private S3 bucket. Do not reuse the current bucket until its policy is confirmed. |
| Types | PNG, JPEG, WebP, AVIF. No SVG, GIF or video. |
| Size | 5 MB per file. Comments in the repo mention a 6 MB request limit on the host. |
| Access | Read: staff. Create, update and delete through generated routes: nobody. |

Fields: `agency` (relationship, required, indexed), `alt` (required), `credit`, `licence` (required), `showsPeople` (checkbox), `consentConfirmed` (checkbox), `scanStatus` (`pending`, `clean`, `infected`, `failed`), and for hand changes `manualScanReason`, `manualScanBy`, `manualScanAt`.

If `showsPeople` is true, `consentConfirmed` must also be true.

The stored file can never be replaced after upload, by anyone. Scan results by hand:

- `infected` can never be changed by hand.
- Any other change to `clean` by hand needs a reason, and records who and when (set by the server).
- Once a scanner is set up, scan results are not changed by hand at all.

Check whether `s3Storage` can be registered twice in 3.84.1 with different buckets. If not, write these files with the AWS SDK and store the object key on a normal collection.

### 5.3 `submissions`

```ts
export const Submissions: CollectionConfig = {
  slug: 'submissions',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'agency', 'status', 'updatedAt'],
  },
  access: {
    create: () => false,
    read: ({ req }) => isStaff(req),
    update: adminInPerson,
    delete: adminInPerson,
  },
  indexes: [{ fields: ['agency', 'externalRef'], unique: true }],
  fields: [
    { name: 'agency', type: 'relationship', relationTo: 'agencies', required: true, index: true },
    { name: 'externalRef', type: 'text', required: true, maxLength: 100 },
    { name: 'contentType', type: 'select', options: ['article'], required: true },
    { name: 'title', type: 'text', required: true, maxLength: 160 },
    { name: 'bodyMarkdown', type: 'textarea', required: true },
    { name: 'topic', type: 'relationship', relationTo: 'categories' },
    { name: 'heroImage', type: 'relationship', relationTo: 'submissionFiles' },
    { name: 'images', type: 'relationship', relationTo: 'submissionFiles', hasMany: true },
    { name: 'metaTitle', type: 'text' },
    { name: 'metaDescription', type: 'textarea' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'in_review',
      options: ['in_review', 'changes_requested', 'rejected', 'accepted', 'published'],
    },
    { name: 'feedback', type: 'textarea' },
    { name: 'internalNotes', type: 'textarea' },
    { name: 'contentHash', type: 'text', index: true },
    { name: 'revision', type: 'number', defaultValue: 1 },
    { name: 'post', type: 'relationship', relationTo: 'posts' },
    // Set by the server when an admin accepts or rejects
    { name: 'decidedBy', type: 'relationship', relationTo: 'users' },
    { name: 'decidedAt', type: 'date' },
  ],
}
```

Make agency-supplied fields read-only for staff, so there is a true record of what was sent. Editing happens on the draft post. `feedback` is shown to the agency; `internalNotes` never is.

As built, the record also keeps the review settings it arrived with (`approvalRequired`, `manualPublishRequired`), the published address (`publishedUrl`), an admin action `finishNow` (section 7.2), and a claim with an expiry (`acceptLock`, `acceptLockUntil`), all set by the server.

An account's API key (an agency's or a staff user's) is never returned through a linked record: only a direct REST read of the account shows it, and GraphQL never does.

## 6. Endpoints

Base path: `/api/v1/agency`. Header: `Authorization: agencies API-Key <key>`.

| Method and path | Purpose | Success |
|---|---|---|
| `POST /files` | Upload one image (multipart) | 201 |
| `POST /submissions` | Send an article | 201, or 200 for an exact repeat |
| `GET /submissions` | List own submissions, paged | 200 |
| `GET /submissions/:id` | Status and feedback | 200 |
| `PUT /submissions/:id` | Resend after changes are requested | 200 |
| `GET /topics` | Topic slugs and names | 200 |

### Rules for every endpoint

1. Check `isAgency(req)`, `active` and `keyExpiresAt`. Custom endpoints do not check login by default.
2. Take the agency ID from `req.user.id`. Never accept it from the request.
3. Filter every lookup by that agency. Return 404 for another agency's record.
4. Accept only the listed fields. Refuse unknown ones.
5. Use `overrideAccess: true` here on purpose, because agency keys have no collection access. This makes rules 1 to 4 the only protection, so each needs a test.
6. Return only the fields in this spec, never the full document. Clear `feedback` when the agency resends.

### Example: send an article

```json
{
  "externalRef": "AGENCY1-DSU-102",
  "contentType": "article",
  "title": "How to Apply for B.Tech at DSU",
  "bodyMarkdown": "## Before you apply\n\nText here.",
  "topic": "admissions",
  "heroImage": "FILE_ID",
  "images": ["FILE_ID"],
  "metaTitle": "How to Apply for B.Tech at DSU",
  "metaDescription": "A step-by-step guide to applying for B.Tech at DSU."
}
```

```json
{
  "id": "SUBMISSION_ID",
  "externalRef": "AGENCY1-DSU-102",
  "status": "in_review",
  "revision": 1,
  "feedback": null,
  "publishedUrl": null
}
```

### List submissions

`GET /submissions?page=1&limit=20`, newest first. The largest `limit` is 100.

```json
{ "items": [], "page": 1, "limit": 20, "totalItems": 0, "totalPages": 0 }
```

Each item has the same fields as the single submission response.

### Repeat submissions

| Case | Result |
|---|---|
| New `externalRef` | Create, 201 |
| Same `externalRef`, same content | Return the existing record, 200 |
| Same `externalRef`, different content | 409. Use `PUT` if changes were requested. |
| `PUT` when status is not `changes_requested` | 409 |

Rely on the unique index for two requests that arrive together. Catch the duplicate error and return the existing record.

### Errors

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Some fields need attention.",
    "fields": [{ "field": "heroImage", "message": "File not found." }]
  }
}
```

Codes: 400 bad request, 401 missing, inactive or expired key, 404 not found, 409 conflict, 413 file too large (`file_too_large`) or JSON body over 1 MB (`request_too_large`), 415 file type not allowed or image unreadable, 422 validation failed, 429 limit reached. Also 503 `not_configured` when the private bucket is not set up, and 500 `server_error`.

Unknown fields are refused with 400 on every request, an exact repeat included.

### Text rules

- Convert Markdown on arrival to confirm that it works, using the approach in `scripts/test-markdown-paste.ts:80-84` with the `posts` editor config.
- Refuse raw HTML in any form (closed or not), and any link that is not `https`, `http`, `mailto` or `tel`.
- Refuse fenced code blocks (```` ``` ```` or `~~~`): the posts editor has no code blocks. Inline code is fine.
- Limit the body to 100,000 characters.
- Refuse image links in Markdown (any `![`). Images go in `images`.
- A line holding only `{{image:FILE_ID}}` places that image there: it becomes a Media block in the draft. The file must be listed in `images`. A marker for any other file, a file placed twice, or a marker not alone on its line is 422.
- With `requireManualPublish` off, every image in `images` must be placed or be the `heroImage`, or the article is 422.

## 7. Review and publishing

### 7.1 Settings

| `requireApproval` | `requireManualPublish` | Result |
|---|---|---|
| On | On | Admin accepts, then admin publishes (default) |
| On | Off | Admin accepts, then the system publishes |
| Off | On | Accepted on arrival, then admin publishes |
| Off | Off | Fully automatic (DSU) |

These are plugin options set in code, not in the admin screen. An article follows the settings in force when it was received.

### 7.2 Automatic path

1. With `requireApproval` off, `POST /submissions` saves the entry and returns `accepted`.
2. A background job waits until every file is `clean`, then creates the post as in "On accept" below.
3. With `requireManualPublish` off, the job publishes the post and sets the status to `published`.
4. If a file is `infected` or `failed`, set the status to `rejected` with a plain reason in `feedback`. Publish nothing.
5. The job checks that the agency is still `active` before creating or publishing. If not, it stops and leaves the entry for an admin.
6. The job is safe to run twice. It never creates a second post.
7. If the job fails after its last retry, leave the status at `accepted` and email the admins.

The job has no signed-in user, so it uses `overrideAccess: true`. Only this job may publish without an admin. Leave `decidedBy` empty and set `decidedAt`.

As built:

- One submission has one post, ever: enforced by a unique index in the database, and the accept steps reuse a post an earlier run made.
- Claims on an article expire after ten minutes, but never while the work holding them goes on: it renews them before every step.
- An admin can finish an accepted article that has no post ("Finish now"); it is published too if it arrived with manual publishing off.
- A resend moves the article in one atomic update, so of several at once only one lands, with or without transactions.

With approval off, `in_review` and `changes_requested` are never used and `PUT` returns 409. Published articles cannot be changed through the API in version 1.

### 7.3 Admin path

| From | Action | To |
|---|---|---|
| `in_review` | Ask for changes (feedback required) | `changes_requested` |
| `in_review` | Reject (feedback required) | `rejected` |
| `in_review` | Accept | `accepted` |
| `changes_requested` | Agency resends | `in_review` |
| `accepted` | Linked post is published | `published` |

Only an admin signed in in person can ask for changes, reject or accept. Enforce these moves in a server hook, not only in the admin screen. Save `decidedBy` and `decidedAt` on the server for each decision.

**On accept**

1. Stop if any file is not `clean`.
2. Copy images to `media`, with alt text and credit.
3. Convert the Markdown and create a `posts` entry as a draft.
4. Save the post ID on the submission and set the status to `accepted`.

Run this as the admin with `overrideAccess: false` and `user: req.user`. If `post` is already set, do not create a second one. If a step fails, leave the status at `in_review` and remove any copied media.

Accepting does not publish when `requireManualPublish` is on. Add a hook so that, apart from the job in 7.2, only an admin can publish or update the live version of a post that came from a submission. Today authors can publish when the review workflow is off. The wider review workflow can stay off for this trial.

As built, "the live version" means any save that is not a real draft (a save with `draft` set but `_status: published` publishes, and counts), a restore of a version to live, an unpublish and a delete. The plugin enforces this itself, on any site.

Images copied into `media` on accept stay hidden from visitors and agencies (lists, reads by id, GraphQL and Payload's file address) until the post is published. If an admin unpublishes the post, the article goes back to `accepted` with no `publishedUrl`, and its images are hidden again, each unless other published content uses it. In production, `publishedUrl` is only ever a public https address from the site's config; otherwise it is null. This holds only while files are served through Payload: a public bucket, or a folder the web server serves directly, would show them. The link from a post to its submission is readable by staff only.

## 8. Limits and scanning

- **Per agency:** count calls per hour against `hourlyLimit` in a shared store such as MongoDB, not in server memory. As built, the window is the clock hour, so up to twice the limit can pass around the turn of an hour; accepted for version 1.
- **Per IP address:** add a limit at the network edge, for example AWS WAF.
- **Scanning:** scan each file in the private bucket and update `scanStatus`. GuardDuty Malware Protection for S3 is one option. Until scanning is live, only an admin may mark a file `clean`, with a reason (section 5.2). The plugin must refuse to start with `requireApproval` off unless scanning is configured. A missing, unknown or failed result is never treated as clean; a scan that never finishes is failed after an hour.
- **Payload internals the plugin brings:** the `payload-jobs-stats` global that its scheduled tasks add is closed to the API by the plugin itself.
- **Clean-up:** delete files not linked to a submission after 7 days.

## 9. Tests that must pass

- An agency key cannot create, read or edit through any generated REST or GraphQL route, other than content already open to the public.
- An agency key cannot read any draft or run the job runner.
- Agency A gets 404 for Agency B's submission, and cannot attach Agency B's files.
- Expired and inactive keys get 401.
- Two identical requests at once create one submission.
- SVG, video, renamed files and files over 5 MB are refused.
- Accepting twice creates one post, and that post is a draft.
- An author cannot accept a submission or publish the post it creates.
- All four setting combinations in 7.1 behave as described.
- With both settings off, a clean article is published without an admin, and an article with an infected file is not.
- Switching an agency off stops its waiting articles from being published.
- `internalNotes` never appears in an agency response.
- Staff sign-in, existing staff keys, MCP and website enquiries still work.

## 10. Build order

The automatic path needs a working job runner. Confirm that the EventBridge rule is live on each site before step 7.

1. Section 4 fixes, with tests
2. `agencies` collection and key checks
3. `submissionFiles` and image upload
4. `submissions` and its endpoints
5. Admin review path and draft post creation
6. Limits, scanning and clean-up
7. Automatic path from 7.2
8. Trial on the NeuronCx site with one agency
9. Audit the client's project, then install the plugin there

**Phase 2:** signed status webhooks through the jobs queue, large files and video sent straight to storage, then more content types.
