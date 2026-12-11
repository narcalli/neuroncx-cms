import { randomBytes } from 'crypto'
import type { CollectionBeforeChangeHook, PayloadRequest, RichTextField } from 'payload'
import { ValidationError } from 'payload'
import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'

/**
 * "Paste a story" on the Story tab. When a customer is saved with text in
 * the box, the text becomes the story article and the box is emptied.
 *
 * Markdown: ## and ### headings, lists, bold, italic, links and pipe tables,
 * converted with the story field's own editor. A quote (lines starting with >)
 * becomes a Quote block; inside it, lines "person: ...", "role: ..." and
 * "photo: <file name in Media>" fill those fields and every other line is the
 * quote. Plain text: nothing is converted; each chunk between blank lines is a
 * paragraph.
 *
 * The import replaces the whole story, so a customer that already has one is
 * refused unless "Replace the existing story" is ticked. A photo that is not
 * in Media, a quote with no text, or a quote, person or role over its length
 * limit refuses the save with a message saying which.
 */

type LexicalNode = Record<string, unknown> & { type?: string; text?: string; children?: LexicalNode[] }

const base = { version: 1, direction: 'ltr', format: '', indent: 0 }
const text = (t: string) => ({ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' })

const textOf = (n: LexicalNode): string => n.text ?? (n.children || []).map(textOf).join('')

/** A story with something in it: an empty editor saves one empty paragraph. */
const hasContent = (story: unknown): boolean => {
  const children = ((story as { root?: { children?: LexicalNode[] } })?.root?.children || []) as LexicalNode[]
  return children.some((n) => n.type !== 'paragraph' || textOf(n).trim().length > 0)
}

// The limits on the Quote block (blocks/StoryQuote/config.ts).
const LIMITS = { quote: 400, person: 80, role: 100 }
const KEY = /^(person|role|photo)\s*:\s*(.*)$/i
const QUOTE_LINE = /^\s{0,3}>/

type Quote = { quote: string; person?: string; role?: string; photo?: string }

const refuse = (path: string, message: string): never => {
  throw new ValidationError({ collection: 'customers', errors: [{ path, message }] })
}

/** The lines of one Markdown quote, ">" removed, as Quote block fields. */
const parseQuote = (lines: string[]): Quote => {
  const q: Quote = { quote: '' }
  const words: string[] = []
  for (const raw of lines) {
    const line = raw.replace(/^\s{0,3}> ?/, '')
    const key = KEY.exec(line.trim())
    if (key) {
      const value = key[2].trim()
      if (value) q[key[1].toLowerCase() as 'person' | 'role' | 'photo'] = value
    } else if (line.trim()) {
      words.push(line.trim())
    }
  }
  q.quote = words.join(' ').replace(/\s+/g, ' ').trim()
  const start = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}...` : s)
  if (!q.quote) refuse('importText', 'A quote has no text, only person, role or photo lines. Add the quote line or remove the quote.')
  for (const k of ['quote', 'person', 'role'] as const) {
    const v = q[k]
    if (v && v.length > LIMITS[k]) refuse('importText', `A quote's ${k} is longer than ${LIMITS[k]} characters: "${start(v)}".`)
  }
  return q
}

/** Markdown in order: runs of ordinary Markdown, and quotes. Code fences are left alone. */
const segment = (markdown: string): ({ kind: 'md'; text: string } | { kind: 'quote'; lines: string[] })[] => {
  const out: ({ kind: 'md'; text: string } | { kind: 'quote'; lines: string[] })[] = []
  let fenced = false
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fenced = !fenced
    const last = out[out.length - 1]
    if (!fenced && QUOTE_LINE.test(line)) {
      if (last?.kind === 'quote') last.lines.push(line)
      else out.push({ kind: 'quote', lines: [line] })
    } else if (last?.kind === 'md') {
      last.text += `\n${line}`
    } else {
      out.push({ kind: 'md', text: line })
    }
  }
  return out
}

/**
 * Payload's table converter keeps the spaces around each cell ("| a |" gives
 * " a "). Trim the first and last piece of text in every cell, so the stored
 * cells hold just their words.
 */
const trimTableCells = (node: LexicalNode): LexicalNode => {
  if (node.type !== 'table') return node
  const trimEnds = (pieces: LexicalNode[]) => {
    const texts = pieces.filter((p) => typeof p.text === 'string')
    if (texts[0]) texts[0].text = (texts[0].text as string).replace(/^\s+/, '')
    const last = texts[texts.length - 1]
    if (last) last.text = (last.text as string).replace(/\s+$/, '')
  }
  for (const row of node.children || []) {
    for (const cell of row.children || []) {
      for (const block of cell.children || []) trimEnds(block.children || [])
    }
  }
  return node
}

const markdownToNodes = async (markdown: string, req: PayloadRequest, storyField: RichTextField): Promise<LexicalNode[]> => {
  const editorConfig = editorConfigFactory.fromField({ field: storyField })
  const parts = segment(markdown)
  const quotes = parts.flatMap((p) => (p.kind === 'quote' ? [parseQuote(p.lines)] : []))

  // Photos are referenced by the file name of an image already in Media.
  const names = [...new Set(quotes.map((q) => q.photo).filter((n): n is string => Boolean(n)))]
  const media = names.length
    ? (
        await req.payload.find({
          collection: 'media',
          where: { filename: { in: names } },
          depth: 0,
          limit: names.length,
          pagination: false,
          overrideAccess: true,
          req,
        })
      ).docs
    : []
  const idByName = new Map(media.map((m) => [String(m.filename), String(m.id)]))
  const missing = names.filter((n) => !idByName.has(n))
  if (missing.length) {
    refuse('importText', `Photo not found in Media: ${missing.join(', ')}. Upload it first, or remove the photo line.`)
  }

  const nodes: LexicalNode[] = []
  let next = 0
  for (const part of parts) {
    if (part.kind === 'quote') {
      const q = quotes[next++]
      nodes.push({
        type: 'block',
        version: 2,
        format: '',
        fields: {
          id: randomBytes(12).toString('hex'),
          blockName: '',
          blockType: 'storyQuote',
          quote: q.quote,
          ...(q.person ? { person: q.person } : {}),
          ...(q.role ? { role: q.role } : {}),
          ...(q.photo ? { photo: idByName.get(q.photo) } : {}),
        },
      })
    } else if (part.text.trim()) {
      const state = convertMarkdownToLexical({ editorConfig, markdown: part.text })
      nodes.push(...((state.root.children || []) as unknown as LexicalNode[]).map(trimTableCells))
    }
  }
  return nodes
}

/** Plain text: each chunk between blank lines is a paragraph; single line breaks are kept. */
const plainToNodes = (plain: string): LexicalNode[] =>
  plain
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .filter((chunk) => chunk.trim())
    .map((chunk) => ({
      ...base,
      type: 'paragraph',
      textFormat: 0,
      children: chunk
        .replace(/\s+$/, '')
        .split('\n')
        .flatMap((line, i) => [...(i ? [{ type: 'linebreak', version: 1 }] : []), ...(line ? [text(line)] : [])]),
    }))

export const importStory: CollectionBeforeChangeHook = async ({ data, originalDoc, req, collection }) => {
  const pasted = typeof data?.importText === 'string' ? data.importText : ''
  if (!pasted.trim()) {
    if (data && 'importText' in data) data.importText = null
    return data
  }

  const current = 'story' in data ? data.story : originalDoc?.story
  const replace = 'importReplace' in data ? data.importReplace : originalDoc?.importReplace
  if (hasContent(current) && !replace) {
    refuse(
      'importReplace',
      'This customer already has a story. Tick "Replace the existing story" to overwrite it with the pasted text, or empty the box.',
    )
  }

  const format = ('importFormat' in data ? data.importFormat : originalDoc?.importFormat) === 'plain' ? 'plain' : 'markdown'
  const storyField = collection.flattenedFields.find((f) => f.name === 'story') as RichTextField | undefined
  if (!storyField) refuse('importText', 'The story field is missing, so nothing could be imported.')

  const children = format === 'plain' ? plainToNodes(pasted) : await markdownToNodes(pasted, req, storyField as RichTextField)
  if (!children.length) refuse('importText', 'Nothing to import: the pasted text has no content.')

  data.story = { root: { ...base, type: 'root', children } }
  data.importText = null
  data.importReplace = false
  return data
}
