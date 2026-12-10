# Customers, as built

**Checked against:** CMS `main` after "Customers: a story card, so the directory can draw one", website `main` after "Customer directory: draw the story card the company page draws". December 2026.

**Config:** `neuroncx-cms/src/collections/Customers/index.ts`

Read this before filling in a customer, before choosing which block shows customers on a page, and before adding a field to the collection.

> `customers.md` in this folder predates the collection being built. Its section 2 describes a `caseStudies` collection with `title`, `clientName`, `outcomeHeadline` and `metrics`, none of which exist. Its policy sections on naming and permission still hold. Use this file for the schema.

---

## 1. The one rule everything follows

A customer is named on the site only when they have agreed to it. `showName` is the switch, and it is off by default.

When `showName` is off, the public API **deletes** fields on the way out, in `stripForVisitors`:

```
image, quotes, results, locations, city, description,
heroHeading, heroSubheading, challenge, approach, storySections
```

It also swaps `name` for `anonymisedName`, nulls `slug`, and forces `hasOwnPage` to false.

This runs on every read without a logged-in user, including when a customer is pulled into a page through a block. The Local API (scripts and jobs) gets the document as saved, so anything publishing from a script must strip it itself.

**Consequence worth internalising:** most customers in a directory are not named, so most of the interesting fields are simply absent by the time a component sees them. Any design that assumes a logo, a figure or a quote will be empty for the majority of records. Design for the stripped case first.

---

## 2. Fields

Sidebar, outside the tabs:

| Field | Type | Required | Notes |
|---|---|---|---|
| `slug` | text | yes | unique. Used in `/customers/<slug>` |
| `status` | select | yes | active, pilot, past. Default active |
| `showName` | checkbox | no | "Show real name". Default **false**. See section 1 |
| `sectors` | relationship, hasMany | no | to `sectors`. Drives filter pills and the card eyebrow |
| `featured` | checkbox | no | default false |
| `order` | number | no | default 100, lower shows first |
| `hasOwnPage` | checkbox | no | "Own page". Only allowed when `showName` is on |

### Tab: Card

| Field | Type | Required | Limit | Survives anonymising |
|---|---|---|---|---|
| `name` | text | yes | 120 | swapped for `anonymisedName` |
| `anonymisedName` | text | yes | 80 | yes, becomes the name |
| `tagline` | text | no | 60 | yes |
| `summary` | textarea | **yes** | 140 | **yes** |
| `image` | upload (media) | no | | **no**, dropped. This is the logo |
| `logoScale` | number | no | 50 to 200 | n/a |

**Story card** (collapsible, added December 2026). All five **survive anonymising**, which is the entire point of them:

| Field | Type | Limit | Notes |
|---|---|---|---|
| `cardPhoto` | upload (media) | | Not the logo. A general photograph |
| `cardPhotoAlt` | text | 160 | What the photo shows |
| `cardTitle` | text | 90 | The headline. "One record across every branch" |
| `cardChallenge` | textarea | 260 | |
| `cardOutcome` | textarea | 260 | |

### Tab: Profile

| Field | Type | Limit | Survives anonymising |
|---|---|---|---|
| `description` | richText | | no, dropped. "About the organisation" |
| `city` | text | 60 | no, dropped |
| `locations` | number | | no, dropped |
| `since` | date | | yes |
| `products` | relationship, hasMany | | yes |
| `integrations` | relationship, hasMany | | yes |

### Tab: Story

Every field here is hidden in the admin unless `hasOwnPage` is ticked, and every one is dropped for a customer who is not named. In practice these exist only for named customers with their own page.

| Field | Type | Limit |
|---|---|---|
| `heroHeading` | text | 70 |
| `heroSubheading` | textarea | 200 |
| `challenge` | richText | |
| `approach` | richText | |
| `results` | array, **max 4** | `metric` 80, `value` 20, `baseline` 40, `period` 40, `source` 120 |
| `storySections` | array | `product` (relationship), `heading` 90, `body` richText |
| `quotes` | array | `quote` 400, `person` 80, `role` 100 |

---

## 3. Where a customer is drawn, and from which fields

Three designs read this collection. They are not interchangeable.

### a. Customer Directory block, grid layout

`neuroncx-cms/src/blocks/CustomerDirectory/config.ts`, drawn by `neuroncx-website/src/blocks/CustomerDirectory/StoryCard.tsx`.

The photo card: photograph, sector in crimson over a headline, then Challenge and Outcome in a line each. The same design as the company page's case cards.

| Card part | Field |
|---|---|
| Photograph | `cardPhoto`, `cardPhotoAlt` |
| Eyebrow | first `sectors[].name` |
| Headline | `cardTitle`, falling back to `name` |
| Challenge line | `cardChallenge` |
| Outcome line | `cardOutcome` |
| "Read story" | only when `hasOwnPage` and a slug survive |

**It degrades per piece, so a half filled record still draws a whole card:**
- no `cardPhoto` gives one of three brand gradients with the name on it
- no `cardChallenge` and no `cardOutcome` falls back to the `summary` line

So the minimum for a usable card is `summary` plus a sector, which every record already has. Filling the five Story card fields is what turns it into the design.

### b. Customer Directory block, list layout

One row per customer: name, `summary`, sector tag. No photo, no pair. This is the right shape for the full `/customers` page, where a column of photo cards would be far too heavy.

### c. The customer's own page

`neuroncx-website/src/app/(frontend)/customers/[slug]/page.tsx`. Only for `hasOwnPage`, so only for named customers. Reads the whole Story tab: hero from `heroHeading` and `heroSubheading`, a results band from `results`, a story column with a sticky contents list built from `challenge`, `approach` and `storySections`, `quotes` set between the sections, then "What they use" from `products` and `integrations`, then related customers and the closing call to action.

Not read by this page, though editors fill them: `summary` (meta description only), `tagline`, `description`. Worth knowing before writing them.

### d. Case Study Grid block

`blocks/CaseStudyGrid`, drawn by `CaseCard.tsx`. An older card: the logo on a white frame, or a gradient placeholder, then the name and the `summary` as the title. Hard capped at 6. It does **not** read the Story card fields. Used by the customer page for "More customers".

---

## 4. Choosing the block for a page

| You want | Use |
|---|---|
| Every customer, filterable, the `/customers` page | Customer Directory, Show = every customer, layout list |
| A short row of chosen customers on another page | Customer Directory, Show = hand-picked, layout grid |
| The same, but you want the older logo card | Case Study Grid |

Customer Directory fields: `eyebrow`, `heading`, `intro`, `populateBy`, `sectors` (collection mode only), `selectedDocs` (hand-picked, **max 6**), `challengeLabel`, `outcomeLabel`, `showFilters`, `layout`, `emptyStateText`.

A hand-picked row keeps the order it was picked in. Every customer keeps `order`. A hand-picked row is read back by id rather than taken from the page payload, so sectors resolve and the anonymising still runs. Picking someone by hand is not a way round "Show real name".

---

## 5. Writing the Story card fields

These five are visible for customers who have **not** agreed to be named. That makes them the one place where careless writing leaks a client.

- Write about the work, never the client. "A diagnostics group running a central booking desk", not "Northwind's Bengaluru desk".
- No figures unless they are confirmed and you would put them in `results`.
- `cardPhoto` is a general photograph. **Never** their premises, their staff, their screens or their branding. A stock image of a desk is correct. A photo of their reception is a disclosure.
- `cardTitle` is what changed, in a few words. Aim for the length of "One record across every branch and channel".
- `cardChallenge` is the before. `cardOutcome` is the after. One sentence each reads best; the limit is 260 characters.

If a sentence would only make sense to someone who knows which client it is, rewrite it.

---

## 6. Known gaps

- `results` is capped at 4 in the CMS and the customer page shows at most 4. A fifth cannot be entered.
- The customer page never renders `summary`, `tagline` or `description`.
- `StoryCard.tsx` duplicates the values in `blocks/CompanyCaseCards/Component.tsx` rather than sharing a card. The two should be folded into one. When that was written it was thought nothing local drew the block; in fact the `company` page carries it, as a draft, so it can be checked through draft preview. Note that draft is behind the live page: its three cards have no photo and different titles.
- The website keeps its own hand-maintained copy of `payload-types.ts`. Adding a field to this collection means mirroring it there by hand; it is not generated.
- Payload strips unknown fields on write and the CMS dev server loads its config at boot. After adding a field, **restart the CMS dev server** or a seed script will save blanks without complaining.
