import { randomBytes } from 'crypto'

import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import type { Payload } from 'payload'

import type { FieldProblem } from './errors'

/** Links an article may carry (spec section 6, Text rules). Relative links are refused too. */
const ALLOWED_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:'])

export type LexicalState = { root: { children: unknown[] } & Record<string, unknown> }

type Problem = string

export const IMAGE_LINK_MESSAGE = 'Remove image links. Send images as files, list them in images, and place each with a line {{image:FILE_ID}}.'
export const MISPLACED_MARKER_MESSAGE = 'Put each {{image:FILE_ID}} on a line of its own.'
export const FENCE_MESSAGE = 'Fenced code blocks (``` or ~~~) are not supported. Write the code as plain text or inline `code`.'

/** A line holding only {{image:FILE_ID}}: an image placed at that point. */
const MARKER = /^\s*\{\{image:([^{}\s]*)\}\}\s*$/
const ANY_MARKER = /\{\{\s*image\s*:/i

export type ImagePlacement = {
  /** The images the article lists; only these may be placed. */
  listed: string[]
  /** The site's block for a placed image, and its upload field. Unset: images cannot be placed. */
  block?: { blockType: string; field: string }
  /** The media id for a placed file, once copied. Unset (checking only): the file id stands in. */
  mediaFor?: (fileId: string) => string
}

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
 * What the Markdown itself breaks, before conversion: fenced code blocks
 * (the target editor has no code blocks, so their contents would become
 * plain paragraphs, HTML included), raw HTML in any form, image links, and
 * links whose address is not https, http, mailto or tel. Inline code is left
 * alone, so an article can mention a tag as `code`.
 */
const textProblems = (markdown: string): Problem[] => {
  const problems: Problem[] = []
  if (markdown.split(/\r?\n/).some((line) => FENCE.test(line))) problems.push(FENCE_MESSAGE)
  let md = withoutCode(markdown)
  // Any "![", whatever follows: an image link, however its brackets are written.
  if (md.includes('![')) problems.push(IMAGE_LINK_MESSAGE)
  // Autolinks (<https://...>, <name@example.com>) are Markdown, not HTML: checked, then taken out.
  md = md.replace(/<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi, (_m, url: string) => {
    if (!schemeOk(url)) problems.push(linkMessage(url))
    return ' '
  })
  md = md.replace(/<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>/g, ' ')
  // A tag name right after "<", then a space, a slash, ">" or the end of the line: closed or not.
  if (/<\/?[a-z][a-z0-9-]*(?=[\s/>]|$)/im.test(md) || /<!--|<![a-z]|<\?/i.test(md)) problems.push('Remove the HTML. Use Markdown only.')
  const links = [
    ...md.matchAll(/\]\(\s*(<[^>]*>|(?:[^\s()]|\([^\s()]*\))+)/g), // [text](url), with one level of brackets in the url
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

/** Where the article places images: marker lines, in order, and the problems with them. */
const markersOf = (lines: string[], placement: ImagePlacement | undefined) => {
  const problems: Problem[] = []
  const at = new Map<number, string>()
  const seen = new Set<string>()
  lines.forEach((line, i) => {
    const m = MARKER.exec(line)
    if (!m) {
      if (ANY_MARKER.test(line)) problems.push(MISPLACED_MARKER_MESSAGE)
      return
    }
    const id = m[1]
    if (!placement?.listed.includes(id)) problems.push(`{{image:${id}}} is not one of this article's images. List the file in images first.`)
    else if (seen.has(id)) problems.push(`{{image:${id}}} is placed twice. Place each image once.`)
    seen.add(id)
    at.set(i, id)
  })
  if (at.size && !placement?.block) problems.push('Images cannot be placed on this site yet. Leave out the {{image:FILE_ID}} lines; an editor places them.')
  return { at, placed: [...seen], problems: [...new Set(problems)] }
}

const blockNode = (block: { blockType: string; field: string }, media: string) => ({
  type: 'block',
  version: 2,
  format: '',
  fields: { id: randomBytes(12).toString('hex'), blockName: '', blockType: block.blockType, [block.field]: media },
})

/**
 * The article's Markdown checked and converted with the target field's own
 * editor, the approach of scripts/test-markdown-paste.ts. A line holding only
 * {{image:FILE_ID}} becomes the site's image block at that point, for a file
 * the article lists; the text between is converted as Markdown. Problems
 * come back as field problems on bodyMarkdown, with the images placed.
 */
export const convertArticle = async (
  payload: Payload,
  target: { collection: string; contentField: string },
  markdown: string,
  placement?: ImagePlacement,
): Promise<{ state: LexicalState; problems: FieldProblem[]; placed: string[] }> => {
  const toField = (message: string): FieldProblem => ({ field: 'bodyMarkdown', message })
  const empty: LexicalState = { root: { children: [] } }
  const lines = markdown.split(/\r?\n/)
  const markers = markersOf(lines, placement)
  const textOnly = lines.map((line, i) => (markers.at.has(i) ? '' : line)).join('\n')
  const before = [...markers.problems, ...textProblems(textOnly)]
  if (before.length) return { state: empty, problems: before.map(toField), placed: markers.placed }

  let state: LexicalState | undefined
  const children: unknown[] = []
  const after: Problem[] = []
  try {
    const editorConfig = await editorConfigFor(payload, target.collection, target.contentField)
    let segment: string[] = []
    const flush = () => {
      if (segment.join('').trim()) {
        const part = convertMarkdownToLexical({ editorConfig, markdown: segment.join('\n') }) as unknown as LexicalState
        after.push(...treeProblems(part))
        state ??= part
        children.push(...part.root.children)
      }
      segment = []
    }
    lines.forEach((line, i) => {
      const id = markers.at.get(i)
      if (id === undefined) return void segment.push(line)
      flush()
      children.push(blockNode(placement!.block!, placement?.mediaFor ? placement.mediaFor(id) : id))
    })
    flush()
  } catch {
    return { state: empty, problems: [toField('The Markdown could not be read. Check it and send it again.')], placed: markers.placed }
  }
  const root = { ...((state as LexicalState | undefined)?.root ?? { type: 'root', format: '', indent: 0, version: 1, direction: null }), children }
  if (!children.length) after.push('The article has no text.')
  return { state: { root }, problems: [...new Set(after)].map(toField), placed: markers.placed }
}
