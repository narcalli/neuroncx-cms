import { GRAPHQL_POST, REST_DELETE, REST_GET, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'

import config from '@/payload.config'

/**
 * Requests through Payload's real REST and GraphQL routes, as
 * src/app/(payload)/api serves them, in the test process. Test files that
 * use these need `// @vitest-environment node`: the routes stream Node
 * buffers, which jsdom's own classes reject.
 */

export const ORIGIN = 'http://localhost:3000'

export type Res = { status: number; body: any; headers: Headers }
const handlers = { GET: REST_GET, POST: REST_POST, PATCH: REST_PATCH, PUT: REST_PUT, DELETE: REST_DELETE }

/** A body is sent as JSON, unless it is FormData (multipart) or raw bytes. */
export const rest = async (method: keyof typeof handlers, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> => {
  const url = new URL(`/api/${path}`, ORIGIN)
  const slug = url.pathname.replace(/^\/api\//, '').split('/')
  const raw = body instanceof FormData || body instanceof Uint8Array
  const res = await handlers[method](config)(
    new Request(url, {
      method,
      headers: raw || body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
    }),
    { params: Promise.resolve({ slug }) },
  )
  const text = await res.text()
  try {
    return { status: res.status, body: JSON.parse(text), headers: res.headers }
  } catch {
    // The MCP endpoint answers as an event stream.
    return { status: res.status, body: text, headers: res.headers }
  }
}

export const graphql = async (query: string, headers: Record<string, string> = {}): Promise<{ data?: any; errors?: any[] }> => {
  const res = await GRAPHQL_POST(config)(
    new Request(`${ORIGIN}/api/graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ query }) }),
  )
  return res.json()
}
