'use client'

import { useConfig, useDocumentInfo, useFormModified } from '@payloadcms/ui'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * "Move to page" in a page block's header (LayoutField/RowLabel.tsx): the
 * block moves to the end of the page chosen (blockMove.ts). Both pages are
 * saved as drafts. Waits for unsaved changes to be saved first, since the
 * move saves this page too.
 */

type PageOption = { id: string; title: string; slug?: string | null }

const box: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: '1px solid var(--theme-elevation-150)',
  borderRadius: 4,
  background: 'var(--theme-input-bg)',
  color: 'var(--theme-text)',
  font: 'inherit',
}

/** A quiet icon button, like Payload's own row controls beside it. */
const iconCss = `
  /* Above Payload's collapse toggle, which covers the whole title bar and would take the click; Payload turns clicks off on the title text, so turn them back on. */
  .ncx-move-to-page{position:relative;z-index:2;pointer-events:auto;display:inline-grid;place-items:center;width:28px;height:28px;margin:0 0 0 auto;padding:0;border:0;border-radius:50%;
    background:none;color:var(--theme-elevation-800);cursor:pointer}
  .ncx-move-to-page:hover{background:var(--theme-elevation-100)}
  .ncx-move-to-page:focus-visible{outline:2px solid var(--theme-elevation-800);outline-offset:1px}
  .ncx-move-to-page svg{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
`

/** Clicks inside must not open or close the block they sit in. */
const stop = (e: React.SyntheticEvent) => e.stopPropagation()

export const MoveToPage: React.FC<{ blockId: string; label: string }> = ({ blockId, label }) => {
  const { config } = useConfig()
  const { id } = useDocumentInfo()
  const modified = useFormModified()
  const api = `${config.serverURL ?? ''}${config.routes.api}`

  const [open, setOpen] = useState(false)
  const [pages, setPages] = useState<PageOption[] | null>(null)
  const [search, setSearch] = useState('')
  const [toId, setToId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || pages || !id) return
    fetch(`${api}/pages?limit=500&depth=0&draft=true&sort=title&select[title]=true&select[slug]=true`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { docs: PageOption[] }) => setPages(d.docs.filter((p) => String(p.id) !== String(id))))
      .catch(() => setPages([]))
  }, [open, pages, api, id])

  if (!id || !blockId) return null

  const q = search.trim().toLowerCase()
  const shown = (pages ?? []).filter((p) => !q || `${p.title} ${p.slug ?? ''}`.toLowerCase().includes(q))
  const target = (pages ?? []).find((p) => String(p.id) === toId)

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
      const result = (await res.json()) as { ok: boolean; error?: string }
      if (!result.ok) throw new Error(result.error || 'The block could not be moved.')
      // The form still holds the block; reload so it shows the saved draft.
      window.location.reload()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const close = () => {
    if (busy) return
    setOpen(false)
    setError(null)
    setToId('')
    setSearch('')
  }

  return (
    <>
      <button
        type="button"
        aria-label="Move to page"
        title="Move to page"
        className="ncx-move-to-page"
        onClick={(e) => {
          stop(e)
          setOpen(true)
        }}
        onPointerDown={stop}
        onKeyDown={stop}
      >
        <style>{iconCss}</style>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
          <path d="M9 10h7m-3-3 3 3-3 3" />
        </svg>
      </button>
      {open
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Move block to another page"
              onClick={(e) => {
                stop(e)
                if (e.target === e.currentTarget) close()
              }}
              onPointerDown={stop}
              onKeyDown={(e) => {
                stop(e)
                if (e.key === 'Escape') close()
              }}
              style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.45)', padding: 16 }}
            >
              <div style={{ width: 'min(520px,100%)', padding: 24, borderRadius: 6, background: 'var(--theme-elevation-0)', color: 'var(--theme-text)', boxShadow: '0 20px 60px rgba(0,0,0,.3)', display: 'grid', gap: 12 }}>
                <p style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Move to page</p>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--theme-elevation-500)' }}>
                  <strong style={{ color: 'var(--theme-text)' }}>{label}</strong> moves to the end of the page you choose. Both pages are saved as drafts; publish both to change the live site.
                </p>
                {modified ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--theme-warning-500)' }}>Save this page first. The move saves it too.</p>
                ) : (
                  <>
                    <input style={box} type="search" placeholder="Search pages" value={search} autoFocus onChange={(e) => setSearch(e.target.value)} />
                    <select style={box} size={8} value={toId} aria-label="Page to move it to" onChange={(e) => setToId(e.target.value)}>
                      {pages === null ? <option disabled>Loading pages</option> : null}
                      {pages && !shown.length ? <option disabled>No pages match</option> : null}
                      {shown.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.title?.trim() || '(untitled)'}
                          {p.slug ? ` (/${p.slug})` : ''}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {error ? <p style={{ margin: 0, fontSize: 13, color: 'var(--theme-error-500)' }}>{error}</p> : null}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn--style-secondary btn--size-small" style={{ margin: 0 }} disabled={busy} onClick={close}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn--style-primary btn--size-small" style={{ margin: 0 }} disabled={busy || modified || !target} onClick={move}>
                    {busy ? 'Moving' : target ? `Move to ${target.title?.trim() || 'this page'}` : 'Move'}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
