'use client'

import { useConfig, useDocumentInfo, useFormFields, useFormModified } from '@payloadcms/ui'
import { useSearchParams } from 'next/navigation'
import React, { useEffect, useMemo, useState } from 'react'

/**
 * "Move a block" in a page's sidebar: pick a block on this page and another
 * page, and the block moves to the end of that page (blockMove.ts). Both
 * pages are saved as drafts. Waits for unsaved changes to be saved first,
 * since the move saves this page too.
 */

type PageOption = { id: string; title: string; slug?: string | null }
type Field = { name?: string; type?: string; fields?: Field[]; tabs?: { fields: Field[] }[]; blocks?: Block[]; blockReferences?: (string | Block)[] }
type Block = { slug: string; labels?: { singular?: unknown } }

/** The layout field's blocks, by slug, with their labels. */
const blockLabels = (fields: Field[], all: Block[]): Record<string, string> => {
  const find = (list: Field[]): Field | undefined => {
    for (const f of list) {
      if (f.name === 'layout' && f.type === 'blocks') return f
      const inner = find([...(f.fields ?? []), ...(f.tabs ?? []).flatMap((t) => t.fields)])
      if (inner) return inner
    }
  }
  const layout = find(fields)
  const blocks = [...(layout?.blocks ?? []), ...(layout?.blockReferences ?? []).map((b) => (typeof b === 'string' ? all.find((x) => x.slug === b) : b))]
  return Object.fromEntries(
    blocks.filter((b): b is Block => Boolean(b)).map((b) => [b.slug, typeof b.labels?.singular === 'string' ? b.labels.singular : b.slug]),
  )
}

const box: React.CSSProperties = { width: '100%', padding: '8px 10px', border: '1px solid var(--theme-elevation-150)', borderRadius: 4, background: 'var(--theme-input-bg)', color: 'var(--theme-text)', font: 'inherit' }

export const MoveBlock: React.FC = () => {
  const { config, getEntityConfig } = useConfig()
  const { id } = useDocumentInfo()
  const modified = useFormModified()
  const api = `${config.serverURL ?? ''}${config.routes.api}`
  const admin = `${config.serverURL ?? ''}${config.routes.admin}`

  // This page's blocks as the form has them, with a label each: the block's own name, else its headline or heading.
  const rows = useFormFields(([fields]) => {
    const layout = fields.layout as { rows?: { id: string; blockType: string; blockName?: string | null }[] } | undefined
    return (layout?.rows ?? []).map((r, i) => {
      const text = ['headline', 'heading', 'title', 'h1'].map((k) => fields[`layout.${i}.${k}`]?.value).find((v) => typeof v === 'string' && v.trim())
      return { id: r.id, blockType: r.blockType, name: (r.blockName || (text as string | undefined) || '').trim() }
    })
  })
  const labels = useMemo(() => {
    const pages = getEntityConfig({ collectionSlug: 'pages' }) as unknown as { fields: Field[] } | undefined
    return blockLabels(pages?.fields ?? [], ((config as unknown as { blocks?: Block[] }).blocks ?? []) as Block[])
  }, [config, getEntityConfig])

  const [pages, setPages] = useState<PageOption[] | null>(null)
  const [blockId, setBlockId] = useState('')
  const [search, setSearch] = useState('')
  const [toId, setToId] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // After a move the page reloads with ?moved=<the other page's id>, to say where the block went.
  const movedTo = useSearchParams()?.get('moved') ?? null

  useEffect(() => {
    if (!id) return
    fetch(`${api}/pages?limit=500&depth=0&draft=true&sort=title&select[title]=true&select[slug]=true`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { docs: PageOption[] }) => setPages(d.docs.filter((p) => String(p.id) !== String(id))))
      .catch(() => setPages([]))
  }, [api, id])

  if (!id) return null

  const q = search.trim().toLowerCase()
  const shown = (pages ?? []).filter((p) => !q || `${p.title} ${p.slug ?? ''}`.toLowerCase().includes(q))
  const block = rows.find((r) => r.id === blockId)
  const target = (pages ?? []).find((p) => String(p.id) === toId)
  const describe = (r: (typeof rows)[number], i: number) => `${i + 1}. ${labels[r.blockType] ?? r.blockType}${r.name ? `: ${r.name.slice(0, 50)}` : ''}`

  const move = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`${api}/pages/${id}/move-block`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockId, toId }),
      })
      const result = (await res.json()) as { ok: boolean; error?: string; to?: { id: string; title: string } }
      if (!result.ok) throw new Error(result.error || 'The block could not be moved.')
      // The form still holds the block; reload so it shows the saved draft.
      const next = new URL(window.location.href)
      next.searchParams.set('moved', result.to?.id ?? toId)
      window.location.assign(next.toString())
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div style={{ marginBottom: 'var(--base)', padding: 14, border: '1px solid var(--theme-elevation-150)', borderRadius: 4 }}>
      <p style={{ margin: '0 0 4px', fontWeight: 600 }}>Move a block</p>
      <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--theme-elevation-500)' }}>
        Moves a block to the end of another page. Both pages are saved as drafts; publish both to change the live site.
      </p>

      {movedTo ? (
        <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--theme-success-500)' }}>
          Block moved to the end of{' '}
          <a href={`${admin}/collections/pages/${movedTo}`}>
            {(pages ?? []).find((p) => String(p.id) === movedTo)?.title || 'the other page'}
          </a>
          . Publish both pages to make it live.
        </p>
      ) : null}

      {modified ? (
        <p style={{ margin: 0, fontSize: 13, color: 'var(--theme-warning-500)' }}>Save this page first. The move saves it too.</p>
      ) : !rows.length ? (
        <p style={{ margin: 0, fontSize: 13 }}>This page has no blocks.</p>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Block
            <select style={box} value={blockId} onChange={(e) => { setBlockId(e.target.value); setConfirming(false) }}>
              <option value="">Choose a block</option>
              {rows.map((r, i) => (
                <option key={r.id} value={r.id}>{describe(r, i)}</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Move to page
            <input style={box} type="search" placeholder="Search pages" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select style={box} size={6} value={toId} onChange={(e) => { setToId(e.target.value); setConfirming(false) }}>
              {pages === null ? <option disabled>Loading pages</option> : null}
              {shown.map((p) => (
                <option key={p.id} value={String(p.id)}>{p.title}{p.slug ? ` (/${p.slug})` : ''}</option>
              ))}
            </select>
          </label>
          {error ? <p style={{ margin: 0, fontSize: 13, color: 'var(--theme-error-500)' }}>{error}</p> : null}
          {!confirming ? (
            <button type="button" className="btn btn--style-secondary btn--size-small" style={{ margin: 0 }} disabled={!block || !target} onClick={() => setConfirming(true)}>
              Move block
            </button>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              <p style={{ margin: 0, fontSize: 13 }}>
                Move <strong>{block ? describe(block, rows.indexOf(block)) : ''}</strong> to the end of <strong>{target?.title}</strong>?
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn--style-primary btn--size-small" style={{ margin: 0 }} disabled={busy} onClick={move}>
                  {busy ? 'Moving' : 'Yes, move it'}
                </button>
                <button type="button" className="btn btn--style-secondary btn--size-small" style={{ margin: 0 }} disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
