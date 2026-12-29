import type { FieldHook, Payload } from 'payload'

/**
 * An account's API key only on a direct read of the account itself. Payload
 * decrypts the key on every read (payload 3.84.1, auth/baseFields/apiKey.js),
 * including when the account is populated into another record: an agency
 * into its articles and files, a staff user into decidedBy, updatedBy,
 * authors, History, versions or an MCP answer. A populated record is read at
 * currentDepth 2 or deeper (fields/hooks/afterRead), so there the key is
 * null (a hook that returns undefined leaves the value as it was). Access still decides who reads the account directly.
 */
export const keyOnDirectReadOnly: FieldHook = ({ value, currentDepth, req }) => {
  // GraphQL fetches each linked record as a read of its own (currentDepth 1), so a link cannot be told from a
  // direct query there: GraphQL never returns a key. The admin screen reads keys over REST.
  if (req?.payloadAPI === 'GraphQL') return null
  return (currentDepth ?? 1) > 1 ? null : value
}

/** Adds keyOnDirectReadOnly to the apiKey field of every collection with API keys. Run on init, once fields are built. */
export const hideLinkedApiKeys = (payload: Payload) => {
  for (const { config } of Object.values(payload.collections)) {
    const auth = config.auth as { useAPIKey?: boolean } | undefined
    if (!auth?.useAPIKey) continue
    const fields = [...config.fields, ...(config.flattenedFields ?? [])] as { name?: string; hooks?: { afterRead?: FieldHook[] } }[]
    for (const field of fields) {
      if (field.name !== 'apiKey') continue
      field.hooks ??= {}
      field.hooks.afterRead ??= []
      if (!field.hooks.afterRead.includes(keyOnDirectReadOnly)) field.hooks.afterRead.push(keyOnDirectReadOnly)
    }
  }
}
