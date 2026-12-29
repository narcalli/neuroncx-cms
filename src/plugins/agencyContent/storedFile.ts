import { readFile } from 'fs/promises'
import path from 'path'

import { createLocalReq, type Payload } from 'payload'

/**
 * The bytes of a stored upload, wherever its collection keeps them: through
 * the storage adapter's own file handler when it has one (the private bucket,
 * @payloadcms/plugin-cloud-storage), else from the collection's folder on
 * disk (tests). The same handlers Payload's file route uses (payload 3.84.1,
 * uploads/endpoints/getFile.js), called directly, so no access check stands
 * between the server and its own file.
 */
export const readStoredFile = async (payload: Payload, collection: string, doc: { filename?: string | null } & Record<string, unknown>): Promise<Buffer> => {
  const filename = doc.filename
  if (!filename) throw new Error(`${collection} ${String(doc.id)} has no file.`)
  const config = (payload.collections as Record<string, { config: { upload?: unknown } } | undefined>)[collection]?.config as
    | { upload?: false | { handlers?: ((...a: unknown[]) => unknown)[]; staticDir?: string } }
    | undefined
  const upload = config?.upload && typeof config.upload === 'object' ? config.upload : undefined
  if (!upload) throw new Error(`${collection} is not an upload collection.`)
  if (upload.handlers?.length) {
    const req = await createLocalReq({}, payload)
    for (const handler of upload.handlers) {
      const res = await handler(req as never, { doc: doc as never, headers: new Headers(), params: { collection, filename } } as never)
      if (res instanceof Response) {
        if (!res.ok) throw new Error(`${collection} file ${filename} could not be read (${res.status}).`)
        return Buffer.from(await res.arrayBuffer())
      }
    }
  }
  const dir = path.resolve(upload.staticDir || collection)
  const file = path.resolve(dir, filename)
  if (!file.startsWith(dir + path.sep)) throw new Error('Invalid file name.')
  return readFile(file)
}
