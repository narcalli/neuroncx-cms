/**
 * Checks Markdown pasted into the customer story editor (src/fields/markdownPaste).
 *
 * - When a paste counts as Markdown: plain prose does not; a list does unless
 *   formatting was copied with it; headings, tables, quotes, bold and links do.
 * - The tidy-up: # becomes ##, ###### becomes #####, table cells lose their spaces,
 *   code fences are left alone.
 * - Quotes: person, role and photo lines fill the Quote block; a colon
 *   elsewhere stays in the quote; a quote with no text, or an over-long one,
 *   is reported.
 * - The Markdown parts convert through the story editor's own Markdown support
 *   (the same transformers the editor uses when you paste): H2 to H5, lists,
 *   bold, a table with a header row and trimmed cells.
 * - The story editor has the paste and table features, and the admin import
 *   map has both, so they load in the admin.
 * - The old "Paste a story" fields are gone from the API.
 *
 * The paste itself happens in the browser and is not run here.
 *
 * Usage (from neuroncx-cms, with the CMS on 3001):
 *   NODE_OPTIONS="--no-deprecation --import=tsx/esm" node --env-file=.env scripts/test-markdown-paste.ts
 */
import fs from 'fs'
import path from 'path'
import { getPayload } from 'payload'
import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'

import config from '../src/payload.config'
import { planMarkdownPaste, type PastePart } from '../src/fields/markdownPaste/plan'

const CMS = (process.env.CMS_URL || 'http://localhost:3001').replace(/\/$/, '')
const out: string[] = []
let failures = 0
const check = (ok: boolean, what: string) => {
  if (!ok) failures++
  out.push(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`)
}

type N = { type?: string; tag?: string; text?: string; format?: number; listType?: string; children?: N[]; headerState?: number }
const textOf = (n: N): string => n.text ?? (n.children || []).map(textOf).join('')
const all = (nodes: N[]): N[] => nodes.flatMap((n) => [n, ...all(n.children || [])])
const md = (parts: PastePart[]) => parts.filter((p) => p.kind === 'markdown').map((p) => (p as { markdown: string }).markdown)
const quotes = (parts: PastePart[]) => parts.filter((p) => p.kind === 'quote') as Extract<PastePart, { kind: 'quote' }>[]

// 1. When a paste counts as Markdown.
out.push('When a paste is Markdown:')
check(planMarkdownPaste('Just a sentence. And another one.') === null, 'plain prose pastes as it is')
check(planMarkdownPaste('- one\n- two') !== null, 'a list on its own is Markdown')
check(planMarkdownPaste('- one\n- two', true) === null, 'a list copied with formatting (Docs, Word) keeps the editor paste')
check(planMarkdownPaste('## A heading\nText', true) !== null, 'a ## heading is Markdown even with formatting copied')
check(planMarkdownPaste('| a | b |\n| --- | --- |\n| 1 | 2 |', true) !== null, 'a pipe table is Markdown')
check(planMarkdownPaste('> A quote', true) !== null && planMarkdownPaste('Some **bold** text', true) !== null && planMarkdownPaste('A [link](https://example.com)', true) !== null, 'a quote, **bold** and a [link](url) are Markdown')

// 2. The tidy-up.
out.push('Tidy-up:')
const tidy = md(planMarkdownPaste('# Top\n#### Deep\n###### Deepest\n| A |  B  |\n|---|---|\n|  x | y |\n```\n# not a heading\n```')!.parts).join('\n')
check(tidy.includes('## Top') && !/^# Top/m.test(tidy), '# becomes ##')
check(/^#### Deep$/m.test(tidy) && /^##### Deepest$/m.test(tidy) && !tidy.includes('######'), '#### stays, ###### becomes #####')
check(tidy.includes('|A|B|') && tidy.includes('|x|y|'), 'table cells lose the spaces around them')
check(tidy.includes('# not a heading') && !tidy.includes('## not a heading'), 'code fences are left alone')

// 3. Quotes.
out.push('Quotes:')
const qp = planMarkdownPaste(
  '> Every call is scored now,\n> not sampled.\n> person: A. Kumar\n> role: Operations lead\n> photo: a-kumar.jpg\n\n> The team works from one record.\n> Role: Quality manager\n\n> Our rule: one record per patient.',
)!
const q = quotes(qp.parts)
check(q.length === 3, `three quotes (${q.length})`)
check(q[0]?.quote === 'Every call is scored now, not sampled.' && q[0]?.person === 'A. Kumar' && q[0]?.role === 'Operations lead' && q[0]?.photo === 'a-kumar.jpg', 'person, role and photo lines fill those fields; the rest is the quote')
check(q[1]?.role === 'Quality manager' && !q[1]?.person, 'a role with no person, key names in any case')
check(q[2]?.quote === 'Our rule: one record per patient.' && !q[2]?.person && !q[2]?.role, 'a colon elsewhere stays in the quote')
const noText = planMarkdownPaste('> person: Someone\n\n## After')!
check(quotes(noText.parts).length === 0 && noText.problems.some((p) => p.includes('no text')), 'a quote with no text is left out and reported')
check(planMarkdownPaste(`> ${'x'.repeat(401)}`)!.problems.some((p) => p.includes('longer than 400')), 'an over-long quote is reported')

// 4. Conversion through the story editor's Markdown support.
out.push('Conversion with the story editor:')
const payload = await getPayload({ config })
const storyField = (payload.collections as any).customers.config.flattenedFields.find((f: any) => f.name === 'story')
const editorConfig = editorConfigFactory.fromField({ field: storyField })
const plan = planMarkdownPaste(
  '# The challenge\nText with **bold** and a [link](https://example.com).\n\n### A part\n#### A detail\n##### A note\n- one\n- two\n\n| Metric | Before | After |\n| --- | --- | --- |\n| Calls scored | 10% | 100% |\n\n> A quote.\n> role: Lead\n\n## What changed\nEnd.',
)!
const nodes = md(plan.parts).flatMap((m) => convertMarkdownToLexical({ editorConfig, markdown: m }).root.children as unknown as N[])
const h2 = nodes.filter((n) => n.type === 'heading' && n.tag === 'h2').map(textOf)
check(h2.join('|') === 'The challenge|What changed', `H2s (${h2.join(', ')})`)
const sub = nodes.filter((n) => n.type === 'heading' && n.tag !== 'h2').map((n) => `${n.tag}=${textOf(n)}`)
check(sub.join('|') === 'h3=A part|h4=A detail|h5=A note', `H3, H4 and H5 (${sub.join(', ')})`)
check(nodes.some((n) => n.type === 'list' && n.listType === 'bullet'), 'a bulleted list')
check(all(nodes).some((n) => n.text === 'bold' && ((n.format ?? 0) & 1) === 1) && all(nodes).some((n) => n.type === 'link'), 'bold and a link')
const rows = nodes.find((n) => n.type === 'table')?.children || []
check(rows.length === 2 && Boolean(rows[0]?.children?.every((c) => (c.headerState ?? 0) > 0)), 'a table with a header row')
check(textOf(rows[1]?.children?.[0] || {}) === 'Calls scored' && textOf(rows[0]?.children?.[2] || {}) === 'After', 'table cells hold just their words')
check(quotes(plan.parts).length === 1 && plan.parts.findIndex((p) => p.kind === 'quote') > plan.parts.findIndex((p) => p.kind === 'markdown'), 'the quote keeps its place between the Markdown parts')

// 5. Wiring.
out.push('Wiring:')
const features: Map<string, unknown> | undefined = storyField?.editor?.editorConfig?.resolvedFeatureMap
check(Boolean(features?.has('markdownPaste') && features?.has('experimental_table')), 'the story editor has the paste and table features')
const postContent = (payload.collections as any).posts.config.flattenedFields.find((f: any) => f.name === 'content')
const postFeatures: Map<string, unknown> | undefined = postContent?.editor?.editorConfig?.resolvedFeatureMap
check(Boolean(postFeatures) && !postFeatures!.has('markdownPaste') && !postFeatures!.has('experimental_table'), 'posts have neither')
const importMap = fs.readFileSync(path.resolve('src/app/(payload)/admin/importMap.js'), 'utf8')
check(
  importMap.includes('@/fields/markdownPaste/feature.client#MarkdownPasteFeatureClient') && importMap.includes('@payloadcms/richtext-lexical/client#TableFeatureClient'),
  'the admin import map loads both',
)
const anyCustomer = (await (await fetch(`${CMS}/api/customers?limit=1&depth=0`)).json()).docs?.[0]
check(Boolean(anyCustomer) && !('importText' in anyCustomer) && !('importFormat' in anyCustomer) && !('importReplace' in anyCustomer), 'the old "Paste a story" fields are gone from the API')

out.push(failures ? `${failures} check(s) FAILED` : 'All checks passed')
fs.writeSync(1, out.join('\n') + '\n')
process.exit(failures ? 1 : 0)
