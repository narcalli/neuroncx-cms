import { createHash } from 'crypto'

import type { Endpoint, Payload } from 'payload'

import type { SignedInAgency } from '../access'
import { agencyEndpoint, type BeforeAgencyCall } from '../auth'
import { readJsonObject } from '../body'
import { AGENCY_FIELDS } from '../collections/submissions'
import { serverContext } from '../context'
import { AgencyApiError, jsonResponse, notFound, validationFailed, type FieldProblem } from '../errors'
import { convertArticle } from '../markdown'
import { submissionsModel } from '../review'
import { BASE_PATH, SUBMISSION_FILES, SUBMISSIONS } from '../slugs'
import { DEFAULT_LIMITS, settingsOf, type AgencyContentOptions } from '../types'

type Doc = Record<string, any>

const ID = /^[a-f0-9]{24}$/i
const REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/
const NOT_FOUND = 'No article with that id.'

/** What an agency is told about one of its articles (spec section 6): these fields and no others. */
export const submissionView = (doc: Doc) => ({
  id: String(doc.id),
  externalRef: String(doc.externalRef),
  status: doc.status,
  revision: typeof doc.revision === 'number' ? doc.revision : 1,
  feedback: doc.feedback ? String(doc.feedback) : null,
  publishedUrl: doc.status === 'published' && doc.publishedUrl ? String(doc.publishedUrl) : null,
})

export type ArticleInput = {
  externalRef: string
  contentType: 'article'
  title: string
  bodyMarkdown: string
  topic?: string
  heroImage?: string
  images: string[]
  metaTitle?: string
  metaDescription?: string
}

/** Only the listed fields (spec section 6, rule 4): 400 naming the others. */
const onlyKnownFields = (body: Record<string, unknown>) => {
  const unknown = Object.keys(body).filter((k) => !(AGENCY_FIELDS as readonly string[]).includes(k))
  if (unknown.length) throw new AgencyApiError('bad_request', 'Some fields are not accepted.', unknown.map((field) => ({ field, message: 'Unknown field.' })))
}

/** The body as parseArticle normalises it (trimmed text, no empty values), unchecked: for spotting a repeat. */
const asSent = (body: Record<string, unknown>): ArticleInput => {
  const t = (name: string) => {
    const v = body[name]
    if (typeof v !== 'string') return undefined
    const out = name === 'bodyMarkdown' ? v : v.trim()
    return out === '' ? undefined : out
  }
  return {
    externalRef: t('externalRef') ?? '',
    contentType: 'article',
    title: t('title') ?? '',
    bodyMarkdown: t('bodyMarkdown') ?? '',
    topic: t('topic'),
    heroImage: t('heroImage'),
    images: Array.isArray(body.images) ? body.images.map(String) : [],
    metaTitle: t('metaTitle'),
    metaDescription: t('metaDescription'),
  }
}

/** The same content, whatever the key order or spacing: what an exact repeat is compared by. */
export const contentHashOf = (input: ArticleInput): string =>
  createHash('sha256')
    .update(
      JSON.stringify([input.externalRef, input.contentType, input.title, input.bodyMarkdown, input.topic ?? null, input.heroImage ?? null, input.images, input.metaTitle ?? null, input.metaDescription ?? null]),
    )
    .digest('hex')

/**
 * The body checked against the spec: only the listed fields (400 otherwise),
 * each of the right type and length, the topic a real topic, every file the
 * agency's own and not failed by the scan (another agency's file is "not
 * found", the same as a file that does not exist), and the Markdown free of
 * HTML, image links and unsafe links, and convertible by the target editor.
 */
const parseArticle = async (
  payload: Payload,
  options: AgencyContentOptions,
  agency: SignedInAgency,
  body: Record<string, unknown>,
  manualPublish: boolean,
): Promise<{ input: ArticleInput; topicId?: string }> => {
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  onlyKnownFields(body)

  const problems: FieldProblem[] = []
  const str = (name: string, required: boolean, max: number): string | undefined => {
    const v = body[name]
    if (v === undefined || v === null || v === '') {
      if (required) problems.push({ field: name, message: 'Required.' })
      return undefined
    }
    if (typeof v !== 'string') {
      problems.push({ field: name, message: 'Must be text.' })
      return undefined
    }
    const t = name === 'bodyMarkdown' ? v : v.trim()
    if (required && !t.trim()) problems.push({ field: name, message: 'Required.' })
    else if (t.length > max) problems.push({ field: name, message: `Use ${max.toLocaleString('en-GB')} characters or fewer.` })
    return t
  }

  const externalRef = str('externalRef', true, 100)
  if (externalRef && !REF.test(externalRef)) problems.push({ field: 'externalRef', message: 'Use letters, digits and . _ : / - only, starting with a letter or digit.' })
  if (body.contentType !== 'article') problems.push({ field: 'contentType', message: 'Must be "article".' })
  const title = str('title', true, 160)
  const bodyMarkdown = str('bodyMarkdown', true, limits.maxBodyChars)
  const topic = str('topic', false, 200)
  const heroImage = str('heroImage', false, 100)
  const metaTitle = str('metaTitle', false, 160)
  const metaDescription = str('metaDescription', false, 300)

  let images: string[] = []
  if (body.images !== undefined && body.images !== null) {
    if (!Array.isArray(body.images) || body.images.some((v) => typeof v !== 'string')) problems.push({ field: 'images', message: 'Must be a list of file ids.' })
    else if (body.images.length > limits.maxImages) problems.push({ field: 'images', message: `List ${limits.maxImages} images or fewer.` })
    else if (new Set(body.images).size !== body.images.length) problems.push({ field: 'images', message: 'List each image once.' })
    else images = body.images as string[]
  }

  // Files: the agency's own only. One query, filtered by the agency, for every id that could be one.
  const wanted = [...new Set([heroImage, ...images].filter((v): v is string => Boolean(v)))]
  const found = wanted.some((id) => ID.test(id))
    ? ((
        await payload.find({
          collection: SUBMISSION_FILES as never,
          where: { and: [{ id: { in: wanted.filter((id) => ID.test(id)) } }, { agency: { equals: agency.id } }] },
          depth: 0,
          pagination: false,
          overrideAccess: true,
          select: { scanStatus: true } as never,
        })
      ).docs as Doc[])
    : []
  const fileProblem = (id: string): string | null => {
    const file = found.find((f) => String(f.id) === id)
    if (!file) return 'File not found.'
    if (file.scanStatus === 'infected' || file.scanStatus === 'failed') return 'This file did not pass the scan. Send another image.'
    return null
  }
  if (heroImage) {
    const p = fileProblem(heroImage)
    if (p) problems.push({ field: 'heroImage', message: p })
  }
  images.forEach((id, i) => {
    const p = fileProblem(id)
    if (p) problems.push({ field: `images[${i}]`, message: p })
  })

  let topicId: string | undefined
  if (topic) {
    const t = options.topics
    const hit = await payload.find({ collection: t.collection as never, where: { [t.slugField]: { equals: topic } }, depth: 0, limit: 1, overrideAccess: false })
    if (!hit.docs.length) problems.push({ field: 'topic', message: 'No topic with that slug. GET /topics lists them.' })
    else topicId = String((hit.docs[0] as Doc).id)
  }

  if (bodyMarkdown && !problems.some((p) => p.field === 'bodyMarkdown')) {
    const converted = await convertArticle(payload, options.target, bodyMarkdown, { listed: images, block: options.target.imageBlock })
    problems.push(...converted.problems)
    // Published with no editor in between: every listed image must be placed, or be the cover.
    if (!manualPublish && !converted.problems.length)
      images.forEach((id, i) => {
        if (id !== heroImage && !converted.placed.includes(id))
          problems.push({ field: `images[${i}]`, message: `Place this image with a line {{image:${id}}}, or make it the heroImage.` })
      })
  }
  if (problems.length) throw validationFailed(problems)
  return {
    input: { externalRef: externalRef!, contentType: 'article', title: title!, bodyMarkdown: bodyMarkdown!, topic, heroImage, images, metaTitle, metaDescription },
    topicId,
  }
}

const dataOf = (input: ArticleInput, topicId: string | undefined) => ({
  externalRef: input.externalRef,
  contentType: input.contentType,
  title: input.title,
  bodyMarkdown: input.bodyMarkdown,
  topic: topicId ?? null,
  heroImage: input.heroImage ?? null,
  images: input.images,
  metaTitle: input.metaTitle ?? null,
  metaDescription: input.metaDescription ?? null,
  contentHash: contentHashOf(input),
})

/** One of the agency's own articles by id, or null: another agency's is never found (spec section 6, rule 3). */
const ownSubmission = async (payload: Payload, agency: SignedInAgency, id: string): Promise<Doc | null> => {
  if (!ID.test(id)) return null
  const found = await payload.find({
    collection: SUBMISSIONS as never,
    where: { and: [{ id: { equals: id } }, { agency: { equals: agency.id } }] },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  return (found.docs[0] as Doc) ?? null
}

const byRef = async (payload: Payload, agency: SignedInAgency, externalRef: string): Promise<Doc | null> =>
  ((
    await payload.find({
      collection: SUBMISSIONS as never,
      where: { and: [{ agency: { equals: agency.id } }, { externalRef: { equals: externalRef } }] },
      depth: 0,
      limit: 1,
      overrideAccess: true,
    })
  ).docs[0] as Doc) ?? null

const repeatOf = (existing: Doc, hash: string): Response => {
  if (existing.contentHash === hash) return jsonResponse(submissionView(existing), 200)
  throw new AgencyApiError('conflict', 'This reference was already used for different content. Use PUT /submissions/{id} when changes are requested.', [
    { field: 'externalRef', message: 'Already used for different content.' },
  ])
}

export const submissionEndpoints = (options: AgencyContentOptions, before?: BeforeAgencyCall): Endpoint[] => {
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const settings = settingsOf(options)

  /**
   * POST /submissions: a new article (201), or an exact repeat of one already
   * sent under this reference (200, the record as it is). The same reference
   * with other content is a conflict (409). Two identical requests at once
   * both try to create; the unique index lets one through, and the other
   * finds it and answers as a repeat.
   */
  const create = agencyEndpoint(
    'post',
    `${BASE_PATH}/submissions`,
    async (req, agency) => {
      const body = await readJsonObject(req, limits.maxJsonBytes)
      // A repeat is recognised before the body is checked again, so a retried request gets the
      // same answer even if, say, a topic has gone since.
      onlyKnownFields(body)
      const sentRef = typeof body.externalRef === 'string' ? body.externalRef.trim() : ''
      const existing = sentRef ? await byRef(req.payload, agency, sentRef) : null
      if (existing) return repeatOf(existing, contentHashOf(asSent(body)))
      const { input, topicId } = await parseArticle(req.payload, options, agency, body, settings.requireManualPublish)
      const hash = contentHashOf(input)
      const status = settings.requireApproval ? 'in_review' : 'accepted'
      let doc: Doc
      try {
        doc = (await req.payload.create({
          collection: SUBMISSIONS as never,
          data: {
            agency: agency.id,
            ...dataOf(input, topicId),
            status,
            revision: 1,
            approvalRequired: settings.requireApproval,
            manualPublishRequired: settings.requireManualPublish,
            ...(settings.requireApproval ? {} : { decidedAt: new Date().toISOString() }),
          } as never,
          depth: 0,
          overrideAccess: true,
          context: serverContext(),
        })) as Doc
      } catch (err) {
        const raced = await byRef(req.payload, agency, input.externalRef)
        if (raced) return repeatOf(raced, hash)
        throw err
      }
      // Accepted on arrival (approval off): the submissions afterChange hook hands it to the automatic job.
      return jsonResponse(submissionView(doc), 201)
    },
    before,
  )

  /** GET /submissions?page=1&limit=20: the agency's own articles, newest first. */
  const list = agencyEndpoint(
    'get',
    `${BASE_PATH}/submissions`,
    async (req, agency) => {
      const params = req.searchParams ?? new URL(req.url ?? 'http://x').searchParams
      const unknown = [...new Set(params.keys())].filter((k) => k !== 'page' && k !== 'limit')
      if (unknown.length) throw new AgencyApiError('bad_request', 'Some query parameters are not accepted.', unknown.map((field) => ({ field, message: 'Unknown parameter.' })))
      const num = (name: string, fallback: number, max: number): number => {
        const raw = params.get(name)
        if (raw === null) return fallback
        if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > max)
          throw new AgencyApiError('bad_request', `${name} must be a whole number from 1 to ${max.toLocaleString('en-GB')}.`, [{ field: name, message: 'Out of range.' }])
        return Number(raw)
      }
      const page = num('page', 1, 1_000_000)
      const limit = num('limit', 20, 100)
      const found = await req.payload.find({
        collection: SUBMISSIONS as never,
        where: { agency: { equals: agency.id } },
        sort: '-createdAt',
        page,
        limit,
        depth: 0,
        overrideAccess: true,
      })
      return jsonResponse({ items: (found.docs as Doc[]).map(submissionView), page, limit, totalItems: found.totalDocs, totalPages: found.totalPages })
    },
    before,
  )

  /** GET /submissions/:id: one of the agency's own articles. */
  const read = agencyEndpoint(
    'get',
    `${BASE_PATH}/submissions/:id`,
    async (req, agency) => {
      const doc = await ownSubmission(req.payload, agency, String(req.routeParams?.id ?? ''))
      if (!doc) throw notFound(NOT_FOUND)
      return jsonResponse(submissionView(doc))
    },
    before,
  )

  /**
   * PUT /submissions/:id: the whole article again, after changes were asked
   * for. Only from changes_requested (409 otherwise, which covers approval
   * off, where that status is never used); the reference stays the same. It
   * goes back to in_review as the next revision, with the old feedback
   * cleared. The update only lands while the record is still at the
   * revision and status it was read at, so a second resend at once is a
   * conflict, not a second revision.
   */
  const resend = agencyEndpoint(
    'put',
    `${BASE_PATH}/submissions/:id`,
    async (req, agency) => {
      const doc = await ownSubmission(req.payload, agency, String(req.routeParams?.id ?? ''))
      if (!doc) throw notFound(NOT_FOUND)
      const body = await readJsonObject(req, limits.maxJsonBytes)
      if (doc.status !== 'changes_requested')
        throw new AgencyApiError('conflict', 'This article can be resent only when changes are requested.', [{ field: 'status', message: `The article is ${String(doc.status).replace('_', ' ')}.` }])
      // The settings the article arrived with.
      const { input, topicId } = await parseArticle(req.payload, options, agency, body, doc.manualPublishRequired !== false)
      if (input.externalRef !== doc.externalRef)
        throw validationFailed([{ field: 'externalRef', message: 'Keep the reference the article was sent with.' }])
      const current = typeof doc.revision === 'number' ? doc.revision : 1
      const changed = new AgencyApiError('conflict', 'The article changed while it was being resent. Read it and try again.')
      // First the move itself, in one atomic update: still changes_requested at the revision read, so of
      // two resends at once only one moves it, with or without a transaction (Payload's own update
      // finds, then writes). Then the content, as a Payload save.
      let moved: unknown
      try {
        moved = await submissionsModel(req.payload).findOneAndUpdate(
          { _id: doc.id, agency: agency.id, status: 'changes_requested', revision: current },
          { $set: { status: 'in_review', revision: current + 1, feedback: null, updatedAt: new Date() } },
          { new: true },
        )
      } catch (err) {
        if ((err as { code?: number }).code === 112) throw changed
        throw err
      }
      if (!moved) throw changed
      let saved: Doc
      try {
        saved = (await req.payload.update({
          collection: SUBMISSIONS as never,
          id: doc.id,
          data: { ...dataOf(input, topicId), status: 'in_review', revision: current + 1, feedback: null } as never,
          depth: 0,
          overrideAccess: true,
          context: serverContext(),
        })) as Doc
      } catch (err) {
        // Put the move back, so the agency can try again.
        await submissionsModel(req.payload).updateOne(
          { _id: doc.id, status: 'in_review', revision: current + 1 },
          { $set: { status: 'changes_requested', revision: current, feedback: doc.feedback ?? null } },
        )
        throw err
      }
      return jsonResponse(submissionView(saved))
    },
    before,
  )

  return [create, list, read, resend]
}

