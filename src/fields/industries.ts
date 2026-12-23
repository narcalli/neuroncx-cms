/**
 * The industries an article can belong to: the value stored on a post, the
 * name shown, and the page it relates to. One list for the CMS; the website
 * keeps a copy (neuroncx-website src/utilities/industries.ts). Separate from
 * the sectors collection and VERTICAL_OPTIONS on purpose: Healthcare is a page,
 * not a sector.
 */
export const INDUSTRIES = [
  { value: 'healthcare', label: 'Healthcare', path: '/healthcare' },
  { value: 'higher-education', label: 'Higher Education', path: '/higher-education' },
] as const

export type Industry = (typeof INDUSTRIES)[number]['value']

export const INDUSTRY_OPTIONS = INDUSTRIES.map(({ value, label }) => ({ value, label }))
