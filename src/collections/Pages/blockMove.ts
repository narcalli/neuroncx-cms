import type { Endpoint, Payload, PayloadRequest } from 'payload'

import { isStaff } from '@/access/staff'

/**
 * Move a block from one page to the end of another (the "Move to page" button
 * in a block's header, MoveToPage.tsx). Both pages are saved as drafts, so the
 * live site changes only when each is published. Runs as the signed-in user,
 * with their access.
 *
 * The block arrives with every field it had, and new row ids, so nothing in
 * it is shared with the page it left. The target is saved first: if the
 * source then fails, the target is put back, so the block is never lost or
 * left on both pages.
 */

type Row = Record<string, unknown> & { id?: string | null; blockType?: string }

export type MoveResult =
  | { ok: true; blockType: string; to: { id: string; title: string } }
  | { ok: false; status: number; error: string }

/** A copy of a value without any row ids, so Payload gives every row a new one. */
export const withoutIds = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(withoutIds)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'id').map(([k, x]) => [k, withoutIds(x)]))
      : v

export const moveBlock = async ({
  payload,
  user,
  fromId,
  blockId,
  toId,
}: {
  payload: Payload
  user: PayloadRequest['user']
  fromId: string
  blockId: string
  toId: string
}): Promise<MoveResult> => {
  if (!isStaff({ user })) return { ok: false, status: 401, error: 'Sign in to move blocks.' }
  if (!fromId || !blockId || !toId) return { ok: false, status: 400, error: 'Choose a block and a page.' }
  if (fromId === toId) return { ok: false, status: 400, error: 'The block is already on this page.' }

  const as = { user, overrideAccess: false, draft: true, depth: 0, context: { disableRevalidate: true } } as const
  const load = async (id: string) => {
    try {
      return await payload.findByID({ ...as, collection: 'pages', id })
    } catch {
      return null
    }
  }
  const [from, to] = await Promise.all([load(fromId), load(toId)])
  if (!from) return { ok: false, status: 404, error: 'This page could not be read.' }
  if (!to) return { ok: false, status: 404, error: 'The page to move it to could not be read.' }

  const fromLayout = (from.layout ?? []) as Row[]
  const block = fromLayout.find((b) => b?.id === blockId)
  if (!block) return { ok: false, status: 404, error: 'That block is not on this page any more. Reload the page.' }
  const toLayout = (to.layout ?? []) as Row[]

  try {
    await payload.update({ ...as, collection: 'pages', id: toId, data: { layout: [...toLayout, withoutIds(block)] } as never })
  } catch (err) {
    return { ok: false, status: 400, error: `The page to move it to did not accept the block: ${(err as Error).message}` }
  }
  try {
    await payload.update({ ...as, collection: 'pages', id: fromId, data: { layout: fromLayout.filter((b) => b?.id !== blockId) } as never })
  } catch (err) {
    // Put the target back, so the block stays only where it was.
    await payload.update({ ...as, collection: 'pages', id: toId, data: { layout: toLayout } as never }).catch(() => undefined)
    return { ok: false, status: 400, error: `This page could not be saved without the block, so nothing moved: ${(err as Error).message}` }
  }
  return { ok: true, blockType: String(block.blockType), to: { id: toId, title: String(to.title ?? '') } }
}

/** POST /api/pages/:id/move-block with { blockId, toId }. */
export const moveBlockEndpoint: Endpoint = {
  path: '/:id/move-block',
  method: 'post',
  handler: async (req) => {
    const body = (await req.json?.().catch(() => ({}))) as { blockId?: unknown; toId?: unknown }
    const result = await moveBlock({
      payload: req.payload,
      user: req.user,
      fromId: String(req.routeParams?.id ?? ''),
      blockId: typeof body?.blockId === 'string' ? body.blockId : '',
      toId: typeof body?.toId === 'string' ? body.toId : '',
    })
    return Response.json(result, { status: result.ok ? 200 : result.status })
  },
}
