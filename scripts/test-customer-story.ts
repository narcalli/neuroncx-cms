/**
 * Checks how a customer page uses the story article (the `story` field) on
 * the local website. Creates test customers through the Local API, loads
 * their pages from the website, checks the markup, and deletes them.
 *
 * - A story with body text is shown: the article, an "On this page" list of
 *   plain H2s and Section headings (not H3s), Section heading eyebrows, a
 *   Quote with a role and no person, and full width Results blocks with their
 *   own numbered sources.
 * - A story with only headings is not shown, and no story section is drawn.
 * - A story whose sections are H3s (fewer than two H2s or Section headings)
 *   lists its H2s and H3s; a story with a single heading has no list.
 * - Tables use the site's styling, not the grey borders Payload writes onto
 *   cells, and the header row and a header column are told apart.
 * - The old story fields and results band are gone: values still stored in
 *   the database for them never reach a page (Northwind has some).
 * - A post still renders.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001 and the website on 3000):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-story.ts
 *
 * Local database only, because it creates, updates and deletes records.
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const SITE = (process.env.SITE_URL_FOR_TESTS || 'http://localhost:3000').replace(/\/$/, '')
const out: string[] = []
let failures = 0
const check = (ok: boolean, what: string) => {
  if (!ok) failures++
  out.push(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`)
}

if (!/(localhost|127\.0\.0\.1)/.test(process.env.DATABASE_URL || '')) {
  fs.writeSync(1, 'Refusing to run: DATABASE_URL is not a local database.\n')
  process.exit(1)
}

const payload = await getPayload({ config })
const ctx = { disableRevalidate: true, skipRag: true }

// Lexical nodes, as the editor saves them.
const text = (t: string) => ({ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' })
const base = { version: 1, direction: 'ltr', format: '', indent: 0 }
const p = (t: string) => ({ ...base, type: 'paragraph', textFormat: 0, children: [text(t)] })
const h = (tag: 'h2' | 'h3' | 'h4' | 'h5', t: string) => ({ ...base, type: 'heading', tag, children: [text(t)] })
const ul = (...items: string[]) => ({
  ...base,
  type: 'list',
  listType: 'bullet',
  tag: 'ul',
  start: 1,
  children: items.map((t, i) => ({ ...base, type: 'listitem', value: i + 1, children: [text(t)] })),
})
let n = 0
const id = () => `6c${String(++n).padStart(22, '0')}`
const block = (fields: Record<string, unknown>) => ({ type: 'block', version: 2, format: '', fields: { id: id(), blockName: '', ...fields } })
const doc = (...children: unknown[]) => ({ root: { ...base, type: 'root', children } })

// Values for the removed story fields, written straight into the database,
// as records saved before the removal still hold them.
const staleOldFields = {
  challenge: doc(p('Old challenge text ZTOLD.')),
  approach: doc(p('Old approach text.')),
  results: [{ metric: 'Old metric ZTOLDMETRIC', value: '-10%' }],
  quotes: [{ quote: 'Old quote ZTOLD.', person: 'Someone' }],
}
const customer = (slug: string, story: unknown) => ({
  name: `ZT ${slug}`,
  anonymisedName: `A test organisation (${slug})`,
  slug,
  summary: 'What changed for them, in one line.',
  showName: true,
  hasOwnPage: true,
  status: 'active',
  heroHeading: `Heading for ${slug}`,
  story,
  _status: 'published',
})

const page = async (path: string) => {
  const res = await fetch(`${SITE}${path}`)
  return { status: res.status, html: await res.text() }
}
// The customer page's own markup, without scripts (they carry build ids),
// without style blocks (they name every class they style) and without the
// <!-- --> markers React puts between adjacent pieces of text.
const articleOf = (html: string) => {
  const a = html.indexOf('<article class="ncx-cust"')
  const b = html.indexOf('</article>', a)
  return a < 0
    ? ''
    : html
        .slice(a, b)
        .replace(/<script[\s\S]*?<\/script>/g, '')
        .replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<!-- -->/g, '')
}
// A class used on an element, not just named in a style block.
const hasClass = (html: string, cls: string) => new RegExp(`class="[^"]*(?<![\\w-])${cls}(?![\\w-])`).test(html)
// One Results block: from its opening tag to its closing </section>.
const bands = (html: string) =>
  [...html.matchAll(/<section class="ncx-story-results not-prose"[\s\S]*?<\/section>/g)].map((m) => m[0])
const tocLinks = (html: string) => {
  const nav = /<nav class="ncx-cust__toc"[\s\S]*?<\/nav>/.exec(html)?.[0] || ''
  return [...nav.matchAll(/href="#([^"]+)"[^>]*>([^<]*)</g)].map((m) => `${m[1]}=${m[2]}`)
}

const created: string[] = []
const make = async (data: any) => {
  const d = await payload.create({ collection: 'customers', data, overrideAccess: true, context: ctx })
  created.push(String(d.id))
  await (payload.db as any).collections.customers.updateOne({ _id: d.id }, { $set: staleOldFields })
  return d
}

try {
  // 1. Headings only: no story is shown, and no story section is drawn.
  out.push('A story with only headings:')
  await make(
    customer(
      'zt-story-headings',
      doc(h('h2', 'Only a heading'), block({ blockType: 'storySection', eyebrow: 'Context', heading: 'Only a section heading' })),
    ),
  )
  const headingsOnly = await page('/customers/zt-story-headings')
  const a = articleOf(headingsOnly.html)
  check(headingsOnly.status === 200 && a.includes('Heading for zt-story-headings'), `the page renders (status ${headingsOnly.status})`)
  check(!hasClass(a, 'ncx-cust__article') && !a.includes('Only a section heading') && !a.includes('id="story"'), 'no article and no story section')
  check(!a.includes('Read the story'), 'no Read the story link to a story that is not there')
  check(!a.includes('ZTOLD') && !hasClass(a, 'ncx-cust__part') && !hasClass(a, 'ncx-cust__results'), 'stored old story fields and results are not shown')

  // 2. Body text: the article is shown.
  out.push('A story with body text:')
  await make(
    customer(
      'zt-story-body',
      doc(
        block({ blockType: 'storySection', eyebrow: 'ZT Eyebrow', heading: 'The challenge here' }),
        p('A paragraph with words ZTBODY.'),
        block({
          blockType: 'storyResults',
          results: [
            { metric: 'First metric', value: '-30%', baseline: '18%', period: 'Q2', source: 'Source one' },
            { metric: 'Second metric', value: '+20%', source: 'Source two' },
          ],
        }),
        h('h2', 'A plain heading'),
        h('h3', 'A subheading not listed'),
        ul('First point', 'Second point'),
        block({ blockType: 'storyQuote', quote: 'A quote from a role ZTQUOTE.', role: 'Operations lead' }),
        block({ blockType: 'storyResults', results: [{ metric: 'Third metric', value: '4x', source: 'Only source' }] }),
      ),
    ),
  )
  const { status, html } = await page('/customers/zt-story-body')
  const b = articleOf(html)
  check(status === 200 && hasClass(b, 'ncx-cust__article') && b.includes('ZTBODY'), `the article is shown (status ${status})`)
  check(b.includes('Read the story'), 'the hero links to the story')
  check(!b.includes('ZTOLD') && !hasClass(b, 'ncx-cust__part'), 'stored old story fields are not shown')
  check(!hasClass(b, 'ncx-cust__results') && !b.includes('ZTOLDMETRIC'), 'there is no fixed results band')
  const links = tocLinks(b)
  check(
    links.join('|') === 'the-challenge-here=The challenge here|a-plain-heading=A plain heading',
    `"On this page" lists the Section heading and the plain H2, in order, and not the H3 (${links.join(', ')})`,
  )
  check(b.includes('id="the-challenge-here"') && b.includes('id="a-plain-heading"'), 'both headings carry the anchors the list links to')
  check(b.includes('ncx-story-section__eyebrow') && b.includes('ZT Eyebrow'), 'the Section heading shows its eyebrow')
  check(b.includes('ZTQUOTE') && b.includes('Operations lead') && !/ncx-story-quote[\s\S]*?<b>/.test(b), 'the Quote shows with a role and no person')
  const [firstBand = '', secondBand = '', ...extra] = bands(b)
  check(Boolean(firstBand && secondBand) && !extra.length, 'both Results blocks are shown')
  // Each band must be a direct child of the article: the rule that widens it
  // to the page container is `.ncx-cust__article > .ncx-story-results`.
  const articleStart = b.search(/<div class="[^"]*(?<![\w-])ncx-cust__article(?![\w-])/)
  const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i
  const depthAt = (from: number, to: number) => {
    let depth = 0
    for (const m of b.slice(from, to).matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g)) {
      if (VOID.test(m[2]) || m[3]) continue
      depth += m[1] ? -1 : 1
    }
    return depth
  }
  const bandStarts = [...b.matchAll(/<section class="ncx-story-results not-prose"/g)].map((m) => m.index ?? -1)
  const depths = bandStarts.map((i) => depthAt(articleStart, i))
  check(
    hasClass(b, 'ncx-cust__storygrid') && articleStart >= 0 && depths.length === 2 && depths.every((d) => d === 1),
    `Results sit directly in the article, inside the grid that widens them to full width (depths ${depths.join(', ')})`,
  )
  if (!depths.length || depths.some((d) => d !== 1)) out.push(`    article markup: ${b.slice(Math.max(articleStart, 0), Math.max(articleStart, 0) + 400)}`)
  check(
    firstBand.includes('Source one') && firstBand.includes('Source two') && /<sup>1<\/sup> ?Source one/.test(firstBand) && /<sup>2<\/sup> ?Source two/.test(firstBand),
    'the first block numbers its own two sources, 1 and 2',
  )
  check(secondBand.includes('Source: Only source') && !secondBand.includes('<sup>'), 'the second block names its one source, unnumbered, starting again')

  // 2b. A story whose sections are H3s, like Ovum: one H2 and several H3s.
  // With fewer than two H2s or Section headings, the list is the H2s and H3s.
  out.push('A story whose sections are H3s:')
  // A fresh slug each run, so the website's data cache never answers with an earlier run.
  const h3Slug = `zt-story-h3-${Date.now().toString(36)}`
  await make(
    customer(
      h3Slug,
      doc(
        h('h2', 'The one main heading'),
        p('Opening text ZTH3.'),
        h('h3', 'First subsection'),
        p('Text.'),
        h('h3', 'Second subsection'),
        h('h4', 'A smaller heading'),
        h('h5', 'A note heading'),
        p('Text.'),
      ),
    ),
  )
  const h3Page = articleOf((await page(`/customers/${h3Slug}`)).html)
  const h3Links = tocLinks(h3Page)
  check(
    h3Links.join('|') === 'the-one-main-heading=The one main heading|first-subsection=First subsection|second-subsection=Second subsection',
    `"On this page" lists the H2 and the H3s, in order (${h3Links.join(', ')})`,
  )
  check(h3Page.includes('<h3 id="first-subsection"') && h3Page.includes('<h3 id="second-subsection"'), 'the H3s carry the anchors the list links to')
  check(/<h4[^>]*>A smaller heading<\/h4>/.test(h3Page) && /<h5[^>]*>A note heading<\/h5>/.test(h3Page), 'H4 and H5 render as headings, and are not listed')

  // 2c. A single heading: no list.
  out.push('A story with a single heading:')
  await make(customer('zt-story-single', doc(h('h2', 'Only heading'), p('Body text ZTSINGLE.'))))
  const single = articleOf((await page('/customers/zt-story-single')).html)
  check(single.includes('ZTSINGLE') && tocLinks(single).length === 0 && !single.includes('class="ncx-cust__toc"'), 'the article shows, with no "On this page" list')

  // 2d. Tables: the site's styling, not Payload's grey cell borders; the
  // header row and a header column are told apart.
  out.push('Tables:')
  const cell = (headerState: number, t: string) => ({
    type: 'tablecell',
    version: 1,
    headerState,
    colSpan: 1,
    rowSpan: 1,
    backgroundColor: null,
    children: [p(t)],
  })
  const row = (...cells: unknown[]) => ({ type: 'tablerow', version: 1, children: cells })
  await make(
    customer(
      'zt-story-table',
      doc(
        p('Before the table ZTTABLE.'),
        {
          type: 'table',
          version: 1,
          children: [
            row(cell(3, 'Metric'), cell(1, 'Value'), cell(1, 'Period')),
            row(cell(2, 'Beds across the group'), cell(0, '400'), cell(0, '2026')),
          ],
        },
      ),
    ),
  )
  const tablePage = articleOf((await page('/customers/zt-story-table')).html)
  const table = /<table class="lexical-table"[\s\S]*?<\/table>/.exec(tablePage)?.[0] || ''
  check(Boolean(table) && table.includes('Beds across the group') && table.includes('400'), 'the table renders')
  // Cells only: the table element itself keeps border-collapse, which draws nothing.
  const cellTags = table.match(/<t[hd][^>]*>/g) || []
  check(cellTags.length === 6 && cellTags.every((t) => !/style="[^"]*(border|padding)/.test(t)), `no grey border or padding written onto the ${cellTags.length} cells`)
  check(/<th class="lexical-table-cell lexical-table-cell-header-1"[^>]*>\s*<p>Value/.test(table), 'a column title is a header-row cell')
  check(/<th class="lexical-table-cell lexical-table-cell-header-2"[^>]*>\s*<p>Beds across the group/.test(table), 'a row label is a header-column cell, styled apart from column titles')
  check(/<td class="lexical-table-cell lexical-table-cell-header-0"[^>]*>\s*<p>400/.test(table), 'a body cell is a plain cell')

  // 3. Northwind still holds the old story fields in the database and has no
  // article: its page shows neither.
  out.push('Northwind:')
  const nwPage = await page('/customers/northwind-diagnostics')
  const nwArticle = articleOf(nwPage.html)
  const nwStored = await (payload.db as any).collections.customers.findOne({ slug: 'northwind-diagnostics' }).lean()
  // Only meaningful while Northwind still holds old values (a record saved before
  // the removal). Re-seeding it writes the article instead, so then this is skipped;
  // the test's own records above carry stale old values either way.
  if (!(nwStored?.challenge || nwStored?.results)) {
    out.push('  SKIP  Northwind holds no old story values (re-seeded), so there is nothing to keep off its page')
  } else {
    check(
      nwPage.status === 200 && !hasClass(nwArticle, 'ncx-cust__part') && !hasClass(nwArticle, 'ncx-cust__results') && !nwArticle.includes('id="story"'),
      `its page renders without the old story or results band, which it still holds in the database (status ${nwPage.status})`,
    )
  }

  // 4. A post still renders through the shared RichText.
  out.push('Posts:')
  const post = (await payload.find({ collection: 'posts', where: { _status: { equals: 'published' } }, limit: 1, overrideAccess: true })).docs[0] as any
  if (!post) check(false, 'a published post exists locally')
  else {
    const res = await page(`/posts/${post.slug}`)
    check(res.status === 200 && res.html.includes('payload-richtext'), `/posts/${post.slug} renders its content (status ${res.status})`)
  }
} finally {
  for (const docId of created.reverse()) await payload.delete({ collection: 'customers', id: docId, overrideAccess: true, context: ctx }).catch(() => {})
  out.push(`Cleanup: deleted ${created.length} test records`)
}

out.push(failures ? `${failures} check(s) FAILED` : 'All checks passed')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
