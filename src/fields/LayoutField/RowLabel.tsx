'use client'

import { useDocumentInfo, useRowLabel } from '@payloadcms/ui'
import React from 'react'

import { MoveToPage } from '@/collections/Pages/MoveToPage'

type Row = { id?: string | null; heading?: string | null; title?: string | null; headline?: string | null }

/**
 * A layout row named by its kind, its name and its own heading, such as
 * "Section: Industry problems" or "Block: Bento Grid, Result-day campaigns".
 * A row without a heading of its own shows its kind and name only.
 *
 * On a page's own layout, each block also has "Move to page" (MoveToPage.tsx).
 */
export const LayoutRowLabel: React.FC<{ kind?: 'section' | 'block'; label?: string; headingDefault?: string }> = ({
  kind,
  label = 'Block',
}) => {
  const row = useRowLabel<Row>()
  const { collectionSlug } = useDocumentInfo()
  const own = (row?.data?.heading || row?.data?.title || row?.data?.headline || '').trim()
  const name = kind ? `${kind === 'section' ? 'Section' : 'Block'}: ${label}` : label
  const text = own ? `${name}, ${own}` : name
  const movable = collectionSlug === 'pages' && /^layout\.\d+$/.test(row?.path ?? '') && row?.data?.id
  if (!movable) return <span>{text}</span>
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <span>{text}</span>
      <MoveToPage blockId={String(row.data.id)} label={own ? `${label}, ${own}` : label} />
    </span>
  )
}
