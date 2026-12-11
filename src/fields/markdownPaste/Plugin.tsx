'use client'

import type { PluginComponent } from '@payloadcms/richtext-lexical'
import { useEditorConfigContext } from '@payloadcms/richtext-lexical/client'
import {
  $createParagraphNode,
  $getSelection,
  $insertNodes,
  $parseSerializedNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  PASTE_COMMAND,
  type LexicalNode,
} from '@payloadcms/richtext-lexical/lexical'
import { $convertFromMarkdownString } from '@payloadcms/richtext-lexical/lexical/markdown'
import { useLexicalComposerContext } from '@payloadcms/richtext-lexical/lexical/react/LexicalComposerContext'
import { toast, useConfig } from '@payloadcms/ui'
import { useEffect } from 'react'

import { planMarkdownPaste, type PastePlan } from './plan'

const blockId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')

/**
 * Pasting Markdown into the customer story editor converts it on the spot:
 * headings, lists, bold, italic, links and tables through the editor's own
 * Markdown support, and > quotes into Quote blocks (see plan.ts). Anything
 * else pastes as the editor normally would.
 */
export const MarkdownPastePlugin: PluginComponent = () => {
  const [editor] = useLexicalComposerContext()
  const { editorConfig } = useEditorConfigContext()
  const {
    config: { serverURL, routes },
  } = useConfig()

  useEffect(() => {
    // Quote photos are file names of images already in Media.
    const photoIds = async (plan: PastePlan): Promise<Map<string, string>> => {
      const names = [...new Set(plan.parts.flatMap((p) => (p.kind === 'quote' && p.photo ? [p.photo] : [])))]
      if (!names.length) return new Map()
      const query = names.map((n, i) => `where[filename][in][${i}]=${encodeURIComponent(n)}`).join('&')
      try {
        const res = await fetch(`${serverURL || ''}${routes.api}/media?${query}&depth=0&limit=${names.length}`, { credentials: 'include' })
        const docs: { id: string; filename: string }[] = res.ok ? (await res.json()).docs : []
        return new Map(docs.map((d) => [d.filename, String(d.id)]))
      } catch {
        return new Map()
      }
    }

    const insert = async (plan: PastePlan) => {
      const ids = await photoIds(plan)
      const problems = [...plan.problems]
      const missing = plan.parts.flatMap((p) => (p.kind === 'quote' && p.photo && !ids.has(p.photo) ? [p.photo] : []))
      if (missing.length) problems.push(`Photo not found in Media: ${missing.join(', ')}. The quote was added without it; pick the photo on the Quote block.`)

      editor.update(() => {
        // Converting Markdown moves the selection into the holder below, which
        // is not in the document, so the paste point is kept and put back.
        const pastePoint = $getSelection()?.clone() ?? null
        const nodes: LexicalNode[] = []
        for (const part of plan.parts) {
          if (part.kind === 'quote') {
            const photo = part.photo ? ids.get(part.photo) : undefined
            nodes.push(
              $parseSerializedNode({
                type: 'block',
                version: 2,
                format: '',
                fields: {
                  id: blockId(),
                  blockName: '',
                  blockType: 'storyQuote',
                  quote: part.quote,
                  ...(part.person ? { person: part.person } : {}),
                  ...(part.role ? { role: part.role } : {}),
                  ...(photo ? { photo } : {}),
                },
              } as never),
            )
          } else {
            // Converted into a holder, then moved to where the cursor is.
            const holder = $createParagraphNode()
            $convertFromMarkdownString(part.markdown, editorConfig.features.markdownTransformers, holder)
            nodes.push(...holder.getChildren())
          }
        }
        $setSelection(pastePoint)
        if (nodes.length) $insertNodes(nodes)
      })
      for (const message of problems) toast.warning(message)
    }

    return editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent) || !event.clipboardData) return false
        const text = event.clipboardData.getData('text/plain')
        const copiedWithFormatting = Boolean(event.clipboardData.getData('text/html'))
        const plan = planMarkdownPaste(text, copiedWithFormatting)
        if (!plan) return false
        event.preventDefault()
        void insert(plan)
        return true
      },
      COMMAND_PRIORITY_HIGH,
    )
  }, [editor, editorConfig, serverURL, routes.api])

  return null
}
