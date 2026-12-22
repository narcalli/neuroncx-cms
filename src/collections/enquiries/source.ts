/**
 * Where an enquiry came from: the visit's landing page, the outside site that
 * referred it, its UTM tags and the device, captured by the website for the
 * visit (neuroncx-website src/utilities/visitSource.ts) and sent with the form.
 * Stored on the enquiry (the Source group), and added to the team email and
 * the NCX lead so the source travels with every lead.
 */

export const DEVICES = ['mobile', 'tablet', 'desktop'] as const
export type Device = (typeof DEVICES)[number]

export type EnquirySource = {
  landingPage?: string | null
  referrer?: string | null
  utmSource?: string | null
  utmMedium?: string | null
  utmCampaign?: string | null
  device?: Device | null
}

const TEXT_KEYS = ['landingPage', 'referrer', 'utmSource', 'utmMedium', 'utmCampaign'] as const
const MAX = 200

/** Only the known keys, as short plain text; anything else is dropped. */
export const cleanSource = (raw: unknown): EnquirySource => {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: EnquirySource = {}
  for (const key of TEXT_KEYS) {
    const value = typeof input[key] === 'string' ? (input[key] as string).replace(/\s+/g, ' ').trim().slice(0, MAX) : ''
    out[key] = value || null
  }
  out.device = DEVICES.includes(input.device as Device) ? (input.device as Device) : null
  return out
}

/** The channel in one line: the UTM tags, else the referring site, else direct. */
export const cameFrom = (s: EnquirySource): string => {
  const utm = [s.utmSource, s.utmMedium, s.utmCampaign].filter(Boolean)
  if (utm.length) return utm.join(' / ')
  return s.referrer || 'Direct'
}

/** Label and value pairs for the email and the NCX lead, empty ones left out. */
export const sourceRows = (s: EnquirySource | null | undefined): [string, string][] => {
  if (!s) return []
  return (
    [
      ['Came from', cameFrom(s)],
      ['Landing page', s.landingPage || ''],
      ['Device', s.device || ''],
    ] as [string, string][]
  ).filter(([, v]) => v)
}
