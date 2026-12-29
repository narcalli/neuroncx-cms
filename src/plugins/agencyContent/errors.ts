import { APIError } from 'payload'

/**
 * The agency API's answers (spec section 6, Errors). Every error has the same
 * shape: { error: { code, message, fields? } }. Messages never mention
 * another agency's work, not even that it exists.
 */

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'not_found'
  | 'conflict'
  | 'file_too_large'
  | 'request_too_large'
  | 'unsupported_file_type'
  | 'validation_failed'
  | 'rate_limited'
  | 'not_configured'
  | 'server_error'

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  file_too_large: 413,
  request_too_large: 413,
  unsupported_file_type: 415,
  validation_failed: 422,
  rate_limited: 429,
  not_configured: 503,
  server_error: 500,
}

export type FieldProblem = { field: string; message: string }

const NO_STORE = { 'Cache-Control': 'no-store' }

export const errorResponse = (code: ErrorCode, message: string, fields?: FieldProblem[], headers?: Record<string, string>): Response =>
  Response.json({ error: { code, message, ...(fields?.length ? { fields } : {}) } }, { status: STATUS[code], headers: { ...NO_STORE, ...headers } })

export const jsonResponse = (body: unknown, status = 200): Response => Response.json(body, { status, headers: NO_STORE })

/** Thrown inside a handler to answer with an error; withAgency turns it into the response. */
export class AgencyApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fields?: FieldProblem[],
    readonly headers?: Record<string, string>,
  ) {
    super(message)
    this.name = 'AgencyApiError'
  }

  toResponse(): Response {
    return errorResponse(this.code, this.message, this.fields, this.headers)
  }
}

export const validationFailed = (fields: FieldProblem[]): AgencyApiError =>
  new AgencyApiError('validation_failed', 'Some fields need attention.', fields)

export const notFound = (what = 'Not found.'): AgencyApiError => new AgencyApiError('not_found', what)

/**
 * An error for the admin and Payload's own routes whose message reaches the
 * person: the production build empties class names, and Payload then answers
 * an unnamed error with "An unknown error occurred." (payload 3.84.1,
 * utilities/formatErrors.js).
 */
export const shownError = (message: string, status: number): APIError => {
  const error = new APIError(message, status, null, true)
  error.name = 'APIError'
  return error
}
