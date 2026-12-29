import { randomUUID } from 'crypto'

import type { Endpoint } from 'payload'

import { agencyEndpoint, type BeforeAgencyCall } from '../auth'
import { MULTIPART_OVERHEAD, readMultipart } from '../body'
import { CONSENT_MESSAGE } from '../collections/submissionFiles'
import { AgencyApiError, jsonResponse, validationFailed, type FieldProblem } from '../errors'
import { detectImageType, extensionFor } from '../images'
import { BASE_PATH, SUBMISSION_FILES } from '../slugs'
import { DEFAULT_LIMITS, type AgencyContentOptions } from '../types'

const FIELDS = new Set(['file', 'alt', 'credit', 'licence', 'showsPeople', 'consentConfirmed'])

const unreadable = () =>
  new AgencyApiError(
    'unsupported_file_type',
    'The image could not be read. Send a valid PNG, JPEG, WebP or AVIF file.',
  )

/** What an agency is told about one of its files: never the stored record itself (spec section 6, rule 6). */
export const fileView = (doc: Record<string, any>) => ({
  id: String(doc.id),
  originalName: doc.originalName ?? null,
  mimeType: doc.mimeType ?? null,
  filesize: doc.filesize ?? null,
  width: doc.width ?? null,
  height: doc.height ?? null,
  alt: doc.alt ?? null,
  credit: doc.credit ?? null,
  licence: doc.licence ?? null,
  showsPeople: doc.showsPeople === true,
  consentConfirmed: doc.consentConfirmed === true,
  scanStatus: doc.scanStatus ?? 'pending',
  createdAt: doc.createdAt ?? null,
})

const text = (form: FormData, name: string): string | undefined => {
  const v = form.get(name)
  return typeof v === 'string' ? v.trim() : undefined
}

const flag = (form: FormData, name: string, problems: FieldProblem[]): boolean => {
  const v = text(form, name)
  if (v === undefined || v === '' || v === 'false') return false
  if (v === 'true') return true
  problems.push({ field: name, message: 'Use true or false.' })
  return false
}

/**
 * POST /api/v1/agency/files: one image, as multipart/form-data, with its alt
 * text, licence, optional credit, and whether it shows people (then consent
 * must be confirmed). The type comes from the file's bytes; the stored name
 * is new (a random id), so another agency's file names never show through.
 * Saved with access overridden, for the signed-in agency only (spec section
 * 6, rules 2 and 5). Waits for the scan as pending.
 */
export const postFile = (options: AgencyContentOptions, before?: BeforeAgencyCall): Endpoint => {
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  return agencyEndpoint(
    'post',
    `${BASE_PATH}/files`,
    async (req, agency) => {
      if (!options.storage) {
        throw new AgencyApiError(
          'not_configured',
          'Image uploads are not set up on this site yet. Ask the site team.',
        )
      }
      const form = await readMultipart(req, limits.maxFileBytes + MULTIPART_OVERHEAD)
      const unknown = [...new Set(form.keys())].filter((k) => !FIELDS.has(k))
      if (unknown.length)
        throw new AgencyApiError(
          'bad_request',
          'Some fields are not accepted.',
          unknown.map((field) => ({ field, message: 'Unknown field.' })),
        )

      const files = form.getAll('file')
      const file = files[0]
      if (files.length !== 1 || typeof file === 'string')
        throw validationFailed([{ field: 'file', message: 'Attach exactly one image as file.' }])
      if (file.size > limits.maxFileBytes)
        throw new AgencyApiError(
          'file_too_large',
          `The image is too large. Each image can be up to ${Math.floor(limits.maxFileBytes / (1024 * 1024))} MB.`,
        )
      const bytes = new Uint8Array(await file.arrayBuffer())
      const type = detectImageType(bytes)
      if (!type)
        throw new AgencyApiError(
          'unsupported_file_type',
          'Send a PNG, JPEG, WebP or AVIF image. SVG, GIF and video are not accepted.',
        )
      // The first bytes can look right on a file that is not an image: decode its header to be sure.
      const sharp = req.payload.config.sharp as unknown as
        | ((input: Buffer) => { metadata: () => Promise<{ width?: number; height?: number }> })
        | undefined
      if (sharp) {
        const meta = await sharp(Buffer.from(bytes))
          .metadata()
          .catch(() => null)
        if (!meta?.width || !meta?.height) throw unreadable()
      }

      const problems: FieldProblem[] = []
      const alt = text(form, 'alt')
      const licence = text(form, 'licence')
      const credit = text(form, 'credit')
      if (!alt)
        problems.push({ field: 'alt', message: 'Describe the image for people who cannot see it.' })
      else if (alt.length > 300)
        problems.push({ field: 'alt', message: 'Use 300 characters or fewer.' })
      if (!licence)
        problems.push({
          field: 'licence',
          message: 'Say under what licence the image may be used.',
        })
      else if (licence.length > 300)
        problems.push({ field: 'licence', message: 'Use 300 characters or fewer.' })
      if (credit && credit.length > 200)
        problems.push({ field: 'credit', message: 'Use 200 characters or fewer.' })
      const showsPeople = flag(form, 'showsPeople', problems)
      const consentConfirmed = flag(form, 'consentConfirmed', problems)
      if (showsPeople && !consentConfirmed)
        problems.push({ field: 'consentConfirmed', message: CONSENT_MESSAGE })
      if (problems.length) throw validationFailed(problems)

      const doc = await req.payload
        .create({
          collection: SUBMISSION_FILES as never,
          data: {
            agency: agency.id,
            originalName: file.name.slice(0, 200),
            alt,
            credit: credit || undefined,
            licence,
            showsPeople,
            consentConfirmed,
            scanStatus: 'pending',
          } as never,
          file: {
            data: Buffer.from(bytes),
            mimetype: type,
            name: `${randomUUID()}.${extensionFor(type)}`,
            size: bytes.byteLength,
          },
          overrideAccess: true,
          depth: 0,
        })
        .catch((err: unknown) => {
          // Payload could not read the image's size or type (its FileUploadError): the file is not a usable image.
          if ((err as { name?: string }).name === 'FileUploadError') throw unreadable()
          throw err
        })
      return jsonResponse(fileView(doc as Record<string, any>), 201)
    },
    before,
  )
}
