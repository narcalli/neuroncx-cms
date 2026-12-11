/**
 * What to do with text pasted into the customer story editor. Pure, so the
 * editor plugin (Plugin.tsx) and the tests share it.
 *
 * Text counts as Markdown when it has Markdown in it: a # heading, a pipe
 * table, a > quote, **bold** or a [link](url), or, when nothing richer was
 * copied with it, a list. Text copied from a formatted page (Google Docs,
 * Word, a web page) carries its own formatting, and Markdown signs are then
 * needed before it is treated as Markdown; a list alone is not enough, so
 * the editor's own paste keeps that formatting.
 *
 * The Markdown is tidied for the story editor, which has H2 to H5: # becomes
 * ##, and ###### becomes #####. Table cells lose the spaces
 * around them, which the table converter would otherwise keep. A > quote
 * becomes a Quote block: lines "person: ...", "role: ..." and "photo: <file
 * name in Media>" fill those fields; every other line is the quote.
 */

export type QuotePart = { kind: 'quote'; quote: string; person?: string; role?: string; photo?: string }
export type PastePart = { kind: 'markdown'; markdown: string } | QuotePart
export type PastePlan = { parts: PastePart[]; problems: string[] }

const HEADING = /^\s{0,3}#{1,6}\s+\S/m
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/m
const QUOTE = /^\s{0,3}>/m
const BOLD = /\*\*[^*\n]+\*\*/
const LINK = /\[[^\]\n]+\]\([^)\s]+\)/
const LIST = /^\s*([-*+]|\d+[.)])\s+\S/m

/** Markdown signs strong enough to win over formatting copied with the text. */
const strong = (text: string) => [HEADING, TABLE_DIVIDER, QUOTE, BOLD, LINK].some((r) => r.test(text))

export const looksLikeMarkdown = (text: string, copiedWithFormatting: boolean): boolean =>
  strong(text) || (!copiedWithFormatting && LIST.test(text))

// The limits on the Quote block (blocks/StoryQuote/config.ts).
const LIMITS = { quote: 400, person: 80, role: 100 } as const
const KEY = /^(person|role|photo)\s*:\s*(.*)$/i
const QUOTE_LINE = /^\s{0,3}>/
const FENCE = /^\s{0,3}(```|~~~)/
const TABLE_ROW = /^\s*\|.*\|\s*$/

/** One Markdown line, tidied for the story editor. */
const tidy = (line: string): string => {
  const heading = /^(\s{0,3})(#{1,6})(\s+.*)$/.exec(line)
  if (heading) {
    const level = '#'.repeat(Math.min(Math.max(heading[2].length, 2), 5))
    return `${heading[1]}${level}${heading[3]}`
  }
  if (TABLE_ROW.test(line)) {
    const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim())
    return `|${cells.join('|')}|`
  }
  return line
}

const parseQuote = (lines: string[], problems: string[]): QuotePart | null => {
  const q: QuotePart = { kind: 'quote', quote: '' }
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
  if (!q.quote) {
    problems.push('A quote had no text, only person, role or photo lines, so it was left out.')
    return null
  }
  for (const k of ['quote', 'person', 'role'] as const) {
    const v = q[k]
    if (v && v.length > LIMITS[k]) {
      problems.push(`A quote's ${k} is longer than ${LIMITS[k]} characters, so the story will not save until it is shortened.`)
    }
  }
  return q
}

/** The plan for a paste, or null when the text is not Markdown. */
export const planMarkdownPaste = (text: string, copiedWithFormatting = false): PastePlan | null => {
  if (!text.trim() || !looksLikeMarkdown(text, copiedWithFormatting)) return null
  const parts: PastePart[] = []
  const problems: string[] = []
  let fenced = false
  let quote: string[] | null = null
  const flushQuote = () => {
    if (!quote) return
    const q = parseQuote(quote, problems)
    if (q) parts.push(q)
    quote = null
  }
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE.test(line)) fenced = !fenced
    if (!fenced && QUOTE_LINE.test(line)) {
      ;(quote ??= []).push(line)
      continue
    }
    flushQuote()
    const last = parts[parts.length - 1]
    const tidied = fenced ? line : tidy(line)
    if (last?.kind === 'markdown') last.markdown += `\n${tidied}`
    else parts.push({ kind: 'markdown', markdown: tidied })
  }
  flushQuote()
  return { parts: parts.filter((p) => p.kind === 'quote' || p.markdown.trim()), problems }
}
