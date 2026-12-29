import type { PayloadRequest } from 'payload'

import { AgencyApiError } from './errors'

/** Room for the multipart boundaries and the text fields around one file. */
export const MULTIPART_OVERHEAD = 64 * 1024

const tooLarge = (max: number) =>
  new AgencyApiError('file_too_large', `The request is too large. Each image can be up to ${Math.floor(max / (1024 * 1024))} MB.`)

/**
 * The request body, read up to a limit. A declared Content-Length over the
 * limit is refused before anything is read, and a stream that runs past it is
 * cut off, so a large upload never sits whole in memory. Payload's own
 * parser has no size limit set here (busboy's default is unlimited), and
 * setting one in the config would cap every upload collection.
 */
export const readBody = async (req: PayloadRequest, maxBytes: number): Promise<Uint8Array> => {
  const declared = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes - MULTIPART_OVERHEAD)
  const stream = (req as unknown as Request).body
  if (!stream) return new Uint8Array()
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge(maxBytes - MULTIPART_OVERHEAD)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/** A multipart body, read within the limit, as FormData. */
export const readMultipart = async (req: PayloadRequest, maxBytes: number): Promise<FormData> => {
  const type = req.headers.get('content-type') ?? ''
  if (!type.toLowerCase().startsWith('multipart/form-data')) throw new AgencyApiError('bad_request', 'Send the image as multipart/form-data.')
  const bytes = await readBody(req, maxBytes)
  try {
    return await new Request('http://local.invalid/', { method: 'POST', headers: { 'content-type': type }, body: bytes }).formData()
  } catch {
    throw new AgencyApiError('bad_request', 'The multipart body could not be read.')
  }
}

/** A JSON body, read within the limit, as an object. */
export const readJsonObject = async (req: PayloadRequest, maxBytes: number): Promise<Record<string, unknown>> => {
  const type = req.headers.get('content-type') ?? ''
  if (!type.toLowerCase().startsWith('application/json')) throw new AgencyApiError('bad_request', 'Send the body as application/json.')
  const declared = Number(req.headers.get('content-length') ?? '')
  const tooBig = () => new AgencyApiError('request_too_large', `The request body is too large. Send up to ${Math.round(maxBytes / 1_000_000)} MB of JSON.`)
  if (Number.isFinite(declared) && declared > maxBytes) throw tooBig()
  let bytes: Uint8Array
  try {
    bytes = await readBody(req, maxBytes)
  } catch (err) {
    if (err instanceof AgencyApiError && err.code === 'file_too_large') throw tooBig()
    throw err
  }
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new AgencyApiError('bad_request', 'The body is not valid JSON.')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AgencyApiError('bad_request', 'The body must be a JSON object.')
  return data as Record<string, unknown>
}
