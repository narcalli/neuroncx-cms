'use client'
import { useAllFormFields, useConfig, useDebounce, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { reduceFieldsToValues } from 'payload/shared'
import React, { useEffect, useMemo, useState } from 'react'

import { type ImageInfo, imagesIn, type PageCheck, pageWarnings, searchWarnings } from './searchCheck'

/**
 * Search check (sidebar, read only, never blocks saving or publishing): the
 * warnings from searchWarnings for the SEO tab's current values, then those
 * from pageWarnings for the hero and blocks. The images placed are looked up
 * in Media for their alt text.
 */

const box: React.CSSProperties = {
  border: '1px solid var(--theme-elevation-150)',
  borderRadius: 4,
  padding: '12px 14px',
  marginBottom: 'var(--base)',
  fontSize: 13,
  lineHeight: 1.45,
}

export const SearchCheck: React.FC = () => {
  const title = useFormFields(([fields]) => fields['meta.title']?.value)
  const description = useFormFields(([fields]) => fields['meta.description']?.value)
  const noIndex = useFormFields(([fields]) => fields['meta.noIndex']?.value)
  const warnings = searchWarnings({ title, description, noIndex })

  const { config } = useConfig()
  const { collectionSlug } = useDocumentInfo()
  const api = `${config.serverURL ?? ''}${config.routes.api}`

  // The whole form changes on every keystroke; read it once typing pauses.
  const [fields] = useAllFormFields()
  const settled = useDebounce(fields, 500)
  const { hero, layout } = useMemo(
    () => reduceFieldsToValues(settled, true) as Pick<PageCheck, 'hero' | 'layout'>,
    [settled],
  )

  const ids = useMemo(
    () => [...new Set(imagesIn([hero, layout]).map((i) => i.id))].sort().join(','),
    [hero, layout],
  )
  const [images, setImages] = useState<Record<string, ImageInfo>>({})
  useEffect(() => {
    if (!ids) return
    const query = `where[id][in]=${ids}&select[alt]=true&select[filename]=true&depth=0&limit=200`
    fetch(`${api}/media?${query}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { docs: ({ id: string } & ImageInfo)[] } | null) => {
        if (d) setImages(Object.fromEntries(d.docs.map((m) => [String(m.id), m])))
      })
      .catch(() => undefined)
  }, [api, ids])

  const labelOf = (slug: string) => {
    const label = config.blocks?.find((b) => b.slug === slug)?.labels?.singular
    return typeof label === 'string' ? label : slug
  }
  const page = pageWarnings({ hero, layout, checkH1: collectionSlug === 'pages', images, labelOf })
  const all = [...warnings, ...page]

  return (
    <div style={box}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>Search check</div>
      {all.length ? (
        <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--theme-warning-700)' }}>
          {all.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <div style={{ color: 'var(--theme-success-600)' }}>Nothing to fix.</div>
      )}
      <div style={{ color: 'var(--theme-elevation-500)', fontSize: 12, marginTop: 8 }}>
        SEO title and description are set in the SEO tab. A guide only. It never stops a save.
      </div>
    </div>
  )
}
