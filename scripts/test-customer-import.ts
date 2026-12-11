/**
 * Checks "Paste a story" (src/collections/Customers/importStory.ts): pasted
 * Markdown or plain text becomes the story article when a customer is saved.
 *
 * - Markdown: ## and ### headings, lists, bold, italic, links and a pipe
 *   table convert; > quotes become Quote blocks with person, role and photo
 *   lines; a colon elsewhere in a quote line stays in the quote.
 * - Plain text: nothing converts; chunks become paragraphs, line breaks kept.
 * - Safety: a customer with a story is refused unless Replace is ticked; an
 *   unknown photo, an empty quote or an over-long quote refuses the save; the
 *   box is empty afterwards; none of the paste fields reach a visitor.
 * - The page: the H2s are in "On this page", the table and quotes render.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001 and the website on 3000):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-customer-import.ts
 *
 * Local database only, because it creates, updates and deletes records.
 */
import fs from 'fs'
import { getPayload } from 'payload'

import config from '../src/payload.config'

const CMS = (process.env.CMS_URL || 'http://localhost:3001').replace(/\/$/, '')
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
const media = (await payload.find({ collection: 'media', limit: 1, overrideAccess: true, depth: 0 })).docs[0] as any
if (!media?.filename) {
  fs.writeSync(1, 'Needs at least one image in Media for the photo checks.\n')
  process.exit(1)
}

type N = { type?: string; tag?: string; text?: string; format?: number; listType?: string; children?: N[]; fields?: any; headerState?: number }
const kids = (d: any): N[] => d?.story?.root?.children || []
const textOf = (n: N): string => n.text ?? (n.children || []).map(textOf).join('')
const all = (nodes: N[]): N[] => nodes.flatMap((n) => [n, ...all(n.children || [])])
const quotesOf = (d: any) => kids(d).filter((n) => n.type === 'block' && n.fields?.blockType === 'storyQuote').map((n) => n.fields)

const stamp = Date.now().toString(36)
const created: string[] = []
const make = async (slug: string, extra: Record<string, unknown> = {}) => {
  const d = await payload.create({
    collection: 'customers',
    overrideAccess: true,
    context: ctx,
    data: {
      name: `ZT ${slug}`,
      anonymisedName: `A test organisation (${slug})`,
      slug,
      summary: 'What changed for them, in one line.',
      showName: true,
      hasOwnPage: true,
      status: 'active',
      heroHeading: `Heading for ${slug}`,
      _status: 'published',
      ...extra,
    } as any,
  })
  created.push(String(d.id))
  return d
}
const save = (id: string | number, data: Record<string, unknown>) =>
  payload.update({ collection: 'customers', id, data: data as any, overrideAccess: true, context: ctx })
// The message of a refused save, or null when it went through.
const refusal = async (fn: () => Promise<unknown>): Promise<string | null> => {
  try {
    await fn()
    return null
  } catch (e: any) {
    return JSON.stringify(e?.data?.errors || e?.message || e)
  }
}

const MARKDOWN = `## The challenge here
Text with **bold words**, *italic words* and a [link](https://example.com).

### A detail
- First point
- Second point

1. Step one
2. Step two

| Metric | Before | After |
| --- | --- | --- |
| Calls scored | 10% | 100% |
| Branches | 3 | 24 |

> Every call is scored now,
> not sampled.
> person: A. Kumar
> role: Operations lead
> photo: ${media.filename}

> The whole team works from one record.
> role: Quality manager

> Our rule: one record per patient.

## What changed
A closing paragraph.`

try {
  // 1. Markdown into an empty story.
  out.push('Markdown:')
  const md = await make(`zt-import-md-${stamp}`)
  const a = await save(md.id, { importFormat: 'markdown', importText: MARKDOWN })
  const nodes = kids(a)
  const h2 = nodes.filter((n) => n.type === 'heading' && n.tag === 'h2').map(textOf)
  check(h2.join('|') === 'The challenge here|What changed', `## becomes H2 (${h2.join(', ')})`)
  check(nodes.some((n) => n.type === 'heading' && n.tag === 'h3' && textOf(n) === 'A detail'), '### becomes H3')
  const lists = nodes.filter((n) => n.type === 'list').map((n) => n.listType)
  check(lists.includes('bullet') && lists.includes('number'), `bulleted and numbered lists (${lists.join(', ')})`)
  const leaves = all(nodes)
  check(leaves.some((n) => n.text === 'bold words' && ((n.format ?? 0) & 1) === 1), '**bold** is bold')
  check(leaves.some((n) => n.text === 'italic words' && ((n.format ?? 0) & 2) === 2), '*italic* is italic')
  check(leaves.some((n) => n.type === 'link' && n.fields?.url === 'https://example.com' && textOf(n) === 'link'), '[text](url) is a link')
  const table = nodes.find((n) => n.type === 'table')
  const rows = table?.children || []
  check(rows.length === 3 && rows.every((r) => r.children?.length === 3), `the pipe table is a 3 by 3 table (${rows.length} rows)`)
  check(Boolean(rows[0]?.children?.every((c) => (c.headerState ?? 0) > 0)) && textOf(rows[1]?.children?.[0] || {}) === 'Calls scored', 'its first row is the header and the cells keep their text')
  const q = quotesOf(a)
  check(q.length === 3, `three > quotes become three Quote blocks (${q.length})`)
  check(
    q[0]?.quote === 'Every call is scored now, not sampled.' && q[0]?.person === 'A. Kumar' && q[0]?.role === 'Operations lead' && String(q[0]?.photo?.id ?? q[0]?.photo) === String(media.id),
    'a quote with person, role and photo: the lines fill those fields, the rest is the quote',
  )
  check(q[1]?.quote === 'The whole team works from one record.' && !q[1]?.person && q[1]?.role === 'Quality manager' && !q[1]?.photo, 'a quote with a role and no person')
  check(q[2]?.quote === 'Our rule: one record per patient.' && !q[2]?.person && !q[2]?.role, 'a colon elsewhere in a quote line stays in the quote')
  const order = nodes.map((n) => (n.type === 'block' ? n.fields.blockType : n.type === 'heading' ? n.tag : n.type))
  check(order.indexOf('table') < order.indexOf('storyQuote') && order.lastIndexOf('h2') > order.lastIndexOf('storyQuote'), 'everything keeps its place in the text')
  check(!a.importText && a.importReplace === false, 'the box is empty after the save')

  // 2. Replacing a story that already has content.
  out.push('Replacing:')
  const refused = await refusal(() => save(md.id, { importText: '## Another story\nWith text.' }))
  check(Boolean(refused?.includes('importReplace') && refused?.includes('already has a story')), 'a customer with a story is refused without Replace')
  check(kids(await payload.findByID({ collection: 'customers', id: md.id, overrideAccess: true })).length === nodes.length, 'and its story is unchanged')
  const replaced = await save(md.id, { importText: '## Another story\nWith text.', importReplace: true })
  check(kids(replaced).length === 2 && textOf(kids(replaced)[0]) === 'Another story', 'with Replace ticked, the pasted text replaces the story')

  // 3. Plain text: nothing converts.
  out.push('Plain text:')
  const plain = await make(`zt-import-plain-${stamp}`)
  const p = await save(plain.id, { importFormat: 'plain', importText: '## Not a heading\n\nSecond paragraph\nwith a line break.\n\n> not a quote' })
  const pn = kids(p)
  check(pn.length === 3 && pn.every((n) => n.type === 'paragraph'), `chunks between blank lines become paragraphs (${pn.map((n) => n.type).join(', ')})`)
  check(textOf(pn[0]) === '## Not a heading' && textOf(pn[2]) === '> not a quote', 'Markdown symbols stay as typed')
  check(Boolean(pn[1]?.children?.some((c) => c.type === 'linebreak')), 'a single line break is kept')

  // 4. Refused imports leave the record as it was.
  out.push('Refused imports:')
  const bad = await make(`zt-import-bad-${stamp}`)
  const noPhoto = await refusal(() => save(bad.id, { importFormat: 'markdown', importText: '> A quote.\n> photo: zt-no-such-file.jpg' }))
  check(Boolean(noPhoto?.includes('zt-no-such-file.jpg')), 'a photo not in Media refuses the save and names the file')
  const empty = await refusal(() => save(bad.id, { importText: '> person: Someone\n> role: Somewhere' }))
  check(Boolean(empty?.includes('has no text')), 'a quote with no quote text is refused')
  const long = await refusal(() => save(bad.id, { importText: `> ${'x'.repeat(401)}` }))
  check(Boolean(long?.includes('longer than 400')), 'a quote over 400 characters is refused')
  check(kids(await payload.findByID({ collection: 'customers', id: bad.id, overrideAccess: true })).length === 0, 'and the story stays empty')

  // 5. Visitors never get the paste fields.
  out.push('Visitors:')
  const restDoc = await (await fetch(`${CMS}/api/customers/${md.id}?depth=0`)).json()
  check(restDoc?.id === String(md.id) && !('importText' in restDoc) && !('importFormat' in restDoc) && !('importReplace' in restDoc), 'REST: no importFormat, importText or importReplace')
  const searched = await fetch(`${CMS}/api/customers?where[importFormat][equals]=markdown`)
  check(!searched.ok, `searching by a paste field is refused (status ${searched.status})`)

  // 6. The page, from the Markdown import (re-imported, since step 2 replaced it).
  out.push('The page:')
  const shown = await make(`zt-import-page-${stamp}`)
  await save(shown.id, { importFormat: 'markdown', importText: MARKDOWN })
  const html = (await (await fetch(`${SITE}/customers/zt-import-page-${stamp}`)).text())
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<!-- -->/g, '')
  const nav = /<nav class="ncx-cust__toc"[\s\S]*?<\/nav>/.exec(html)?.[0] || ''
  const toc = [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
  check(toc.join('|') === 'the-challenge-here|what-changed', `"On this page" lists the two H2s (${toc.join(', ')})`)
  check(/<div class="lexical-table-container"><table class="lexical-table"/.test(html) && /<th[^>]*>[\s\S]*?Metric/.test(html) && html.includes('Calls scored'), 'the table renders with its header row')
  check((html.match(/<figure class="ncx-story-quote/g) || []).length === 3 && /ncx-story-quote[\s\S]*?<img/.test(html), 'the three quotes render, the first with its photo')
} finally {
  for (const docId of created.reverse()) await payload.delete({ collection: 'customers', id: docId, overrideAccess: true, context: ctx }).catch(() => {})
  out.push(`Cleanup: deleted ${created.length} test records`)
}

out.push(failures ? `${failures} check(s) FAILED` : 'All checks passed')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
