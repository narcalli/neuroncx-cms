# Trying the agency API on this machine

A way to try agency image uploads, and the flow with `requireApproval` and `requireManualPublish` both off, without a bucket or GuardDuty. It is for this machine only.

## How it is kept local

- It is on only when `LOCAL_AGENCY_TRIAL` is set in the shell. It is never set in a `.env` file.
- The CMS refuses to start with it when `NODE_ENV` is production, or when `DATABASE_URL` is not `mongodb://127.0.0.1`, `localhost` or `[::1]` (`localTrial` in `src/plugins/agencyContent/neuroncx.ts`).
- The name is not on the `amplify.yml` allowlist, so it never reaches the live CMS (a test checks this).
- The plugin refuses local file storage and the stand-in scanner in production, whatever sets them.
- `scripts/agency-local.ts` stops before reading anything when the database is not on this machine.
- Without it, the site's settings are unchanged: both review settings on, the private bucket, GuardDuty when set up.

## The two modes

| Value | What changes |
|---|---|
| `images` | Agency images go to a folder in the system temp directory (`ncx-agency-local-trial`). Both review settings stay on. There is no scanner, so an admin marks each file clean by hand. |
| `both-off` | The same folder, plus `requireApproval` and `requireManualPublish` off, and a stand-in scanner that goes by the file name: a name with `infected` in it is infected, one with `pending` stays pending, any other is clean. |

## Start it

In PowerShell, from `neuroncx-cms`:

```powershell
$env:LOCAL_AGENCY_TRIAL = "both-off"   # or "images"
corepack pnpm dev -p 3001
```

Then, in the admin at http://localhost:3001/admin:

1. Make sure at least one category has a slug. That slug is the article's `topic`.
2. Create an agency under Agencies, tick "Enable API Key", and save. Copy the key.

## Send an image and an article

In a second PowerShell window, from `neuroncx-cms`:

```powershell
$key = "<the agency key>"
$h = @{ Authorization = "agencies API-Key $key" }
$api = "http://localhost:3001/api/v1/agency"

# One image. Put "infected" or "pending" in the file name to try those.
curl.exe -s -H "Authorization: agencies API-Key $key" -F "file=@C:\path\to\campus.png" -F "alt=Students outside the main building" -F "licence=Owned by the agency" "$api/files"

# The article, with the file id from above.
$id = "<file id>"
$body = @{
  externalRef = "LOCAL-TRIAL-1"; contentType = "article"; title = "Local trial article"; topic = "<category slug>"
  heroImage = $id; images = @($id)
  bodyMarkdown = "## Before you apply`n`nSome text.`n`n{{image:$id}}`n`nMore text."
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/submissions" -Headers $h -ContentType "application/json" -Body $body
```

## Run the jobs by hand

On the live site the scheduler runs the jobs every minute. Here, in a window with the same `LOCAL_AGENCY_TRIAL`, while the dev server is running:

```powershell
$env:LOCAL_AGENCY_TRIAL = "both-off"
$env:NODE_OPTIONS = "--no-deprecation --import=tsx/esm"
node --env-file=.env scripts/agency-local.ts run      # scan check, then the article jobs
node --env-file=.env scripts/agency-local.ts status   # articles, their files and posts
```

`run` needs `CRON_SECRET` in `.env` and a local `NEXT_PUBLIC_SERVER_URL`. It refuses anything else.

What to expect:

- `both-off`: after `run`, the file is clean (or infected, or pending, by its name), and the article becomes a published post with its image in place. An infected file rejects the article with a plain reason. Sent after the scan has finished, an article with an infected file is refused straight away. A pending file leaves the article waiting.
- `images`: the file stays pending. In the admin, open it under Submission Files, set the scan to clean with a reason, and send the article. Under Submissions, set the article to accepted, then `run`. The post is made as a draft, and an admin publishes it.

## Clean up

```powershell
node --env-file=.env scripts/agency-local.ts clean-up         # counts only, deletes nothing
node --env-file=.env scripts/agency-local.ts clean-up --yes   # deletes it all
Remove-Item Env:LOCAL_AGENCY_TRIAL, Env:NODE_OPTIONS
```

`clean-up --yes` deletes, in the local database only, every agency, agency file and article, the posts and images made from them, the call counts and the agency jobs, and removes the local files folder. Then stop the dev server and start it again without `LOCAL_AGENCY_TRIAL`.
