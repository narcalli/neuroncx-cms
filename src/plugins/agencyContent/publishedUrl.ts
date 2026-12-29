type PublishedUrl = (doc: Record<string, unknown>) => string | null

const PRIVATE_HOST = /^(localhost|0\.0\.0\.0|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[?::1\]?)$|\.local$|\.localhost$/i

/**
 * The address an agency is given for its published article, kept public.
 * In production it must be https on a public host: localhost, a private
 * address, plain http or anything that is not an address gives null, and
 * the error is logged once per address, so an agency is never sent a
 * link that only works on the server. Outside production, any address goes.
 */
export const publicAddressOnly = (publishedUrl: PublishedUrl): PublishedUrl => {
  const warned = new Set<string>()
  return (doc) => {
    const url = publishedUrl(doc)
    if (!url || process.env.NODE_ENV !== 'production') return url ?? null
    let ok = false
    try {
      const parsed = new URL(url)
      ok = parsed.protocol === 'https:' && !PRIVATE_HOST.test(parsed.hostname)
    } catch {
      ok = false
    }
    if (ok) return url
    if (!warned.has(url)) {
      warned.add(url)
      console.error(`Agency content: the published address "${url}" is not a public https address, so agencies are given none. Set the public website address (NEXT_PUBLIC_SITE_URL).`)
    }
    return null
  }
}
