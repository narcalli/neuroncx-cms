import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { Payload } from 'payload'

import type { FieldProblem } from './errors'

/** Links an article may carry (spec section 6, Text rules). Relative links are refused too. */
const ALLOWED_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:'])

export type LexicalState = { root: { children: unknown[] } & Record<string, unknown> }

type Problem = string

const INLINE_CODE = /(`+)(?:[^`]|[^`].*?[^`])\1(?!`)/g
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Fenced code blocks and inline code spans, blanked so their contents are not read as Markdown or HTML. */
const withoutCode = (md: string): string => {
  let fence: string | null = null
  const lines = md.split(/\r?\n/).map((line) => {
    const opener = FENCE.exec(line)
    if (fence) {
      if (opener && opener[1][0] === fence[0] && opener[1].length >= fence.length) fence = null
      return ''
    }
    if (opener) {
      fence = opener[1]
      return ''
    }
    return line.replace(INLINE_CODE, (m) => ' '.repeat(m.length))
  })
  return lines.join('\n')
}

const schemeOk = (url: string): boolean => {
  const trimmed = url.trim().replace(/^<|>$/g, '')
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed)
  return Boolean(m && ALLOWED_SCHEMES.has(`${m[1].toLowerCase()}:`))
}

const linkMessage = (url: string) => `The link ${url.replace(/^<|>$/g, '')} is not allowed. Use https, http, mailto or tel links.`

/**
 * What the Markdown itself breaks, before conversion: raw HTML, image links,
 * and links whose address is not https, http, mailto or tel. Code is left
 * alone, so an article can show HTML inside a code block.
 */
const textProblems = (markdown: string): Problem[] => {
  const problems: Problem[] = []
  let md = withoutCode(markdown)
  if (/!\[[^\]]*\]\s*[([]/.test(md)) problems.push('Remove image links. Send images as files and list them in images; an editor places them.')
  // Autolinks (<https://...>, <name@example.com>) are Markdown, not HTML: checked, then taken out.
  md = md.replace(/<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi, (_m, url: string) => {
    if (!schemeOk(url)) problems.push(linkMessage(url))
    return ' '
  })
  md = md.replace(/<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>/g, ' ')
  if (/<\/?[a-z][a-z0-9-]*(\s[^>]*)?\/?>|<!--|<![a-z]|<\?/i.test(md)) problems.push('Remove the HTML. Use Markdown only.')
  const links = [
    ...md.matchAll(/\]\(\s*(<[^>]*>|[^\s)]+)/g), // [text](url)
    ...md.matchAll(/^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/gm), // [ref]: url
  ].map((m) => m[1])
  for (const url of links) if (!schemeOk(url)) problems.push(linkMessage(url))
  return [...new Set(problems)]
}

/** Every node in a Lexical tree. */
const nodesOf = (node: unknown, out: Record<string, any>[] = []): Record<string, any>[] => {
  if (!node || typeof node !== 'object') return out
  out.push(node as Record<string, any>)
  for (const child of (node as { children?: unknown[] }).children ?? []) nodesOf(child, out)
  return out
}

/** What the converted article holds that it may not, checked a second time on the editor's own result. */
const treeProblems = (state: LexicalState): Problem[] => {
  const problems: Problem[] = []
  for (const n of nodesOf(state.root)) {
    if (['upload', 'image', 'relationship', 'block', 'inlineBlock'].includes(n.type))
      problems.push('Use plain Markdown: headings, paragraphs, lists, quotes, links and code. Images and blocks are placed by an editor.')
    const url = n.fields?.url ?? n.url
    if ((n.type === 'link' || n.type === 'autolink') && (n.fields?.linkType ?? 'custom') === 'custom' && typeof url === 'string' && !schemeOk(url))
      problems.push(linkMessage(url))
  }
  return [...new Set(problems)]
}

/** The editor of a rich text field in a collection, from the built config (the field's own features). */
export const editorConfigFor = async (payload: Payload, collection: string, field: string) => {
  const collections = payload.collections as Record<string, { config: { flattenedFields: Record<string, any>[] } }>
  const found = collections[collection]?.config.flattenedFields.find((f) => f.name === field && f.type === 'richText')
  if (!found) throw new Error(`agencyContentPlugin: ${collection}.${field} is not a rich text field.`)
  return editorConfigFactory.fromField({ field: found as never })
}

/**
 * The article's Markdown checked and converted with the target field's own
 * editor, the approach of scripts/test-markdown-paste.ts. Problems come back
 * as field problems on bodyMarkdown.
 */
export const convertArticle = async (
  payload: Payload,
  target: { collection: string; contentField: string },
  markdown: string,
): Promise<{ state: LexicalState; problems: FieldProblem[] }> => {
  const toField = (message: string): FieldProblem => ({ field: 'bodyMarkdown', message })
  const empty: LexicalState = { root: { children: [] } }
  const before = textProblems(markdown)
  if (before.length) return { state: empty, problems: before.map(toField) }
  let state: LexicalState
  try {
    const editorConfig = await editorConfigFor(payload, target.collection, target.contentField)
    state = convertMarkdownToLexical({ editorConfig, markdown }) as unknown as LexicalState
  } catch {
    return { state: empty, problems: [toField('The Markdown could not be read. Check it and send it again.')] }
  }
  const after = treeProblems(state)
  if (!state.root.children.length) after.push('The article has no text.')
  return { state, problems: after.map(toField) }
}
