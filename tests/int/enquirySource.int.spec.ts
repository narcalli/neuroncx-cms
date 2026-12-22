import { describe, expect, it } from 'vitest'

import { Enquiries } from '@/collections/Enquiries'
import { cameFrom, cleanSource, sourceRows } from '@/collections/enquiries/source'

/** Where an enquiry came from, as the website sends it with the form. */

describe('cleaning the source', () => {
  it('keeps the known keys as short plain text, and drops the rest', () => {
    const clean = cleanSource({
      landingPage: ' /pricing ',
      referrer: 'google.com',
      utmSource: 'x'.repeat(500),
      device: 'mobile',
      email: 'asha@example.com',
    })
    expect(clean).toEqual({
      landingPage: '/pricing',
      referrer: 'google.com',
      utmSource: 'x'.repeat(200),
      utmMedium: null,
      utmCampaign: null,
      device: 'mobile',
    })
    expect(clean).not.toHaveProperty('email')
  })

  it('turns anything unexpected into nothing', () => {
    expect(cleanSource('nonsense')).toMatchObject({ landingPage: null, device: null })
    expect(cleanSource({ device: 'fridge', landingPage: 42 })).toMatchObject({ landingPage: null, device: null })
  })
})

describe('describing the source', () => {
  it('names the channel from the UTM tags, else the referrer, else direct', () => {
    expect(cameFrom({ utmSource: 'linkedin', utmMedium: 'paid', utmCampaign: 'dec-launch', referrer: 'linkedin.com' })).toBe('linkedin / paid / dec-launch')
    expect(cameFrom({ referrer: 'google.com' })).toBe('google.com')
    expect(cameFrom({})).toBe('Direct')
  })

  it('gives the email and NCX lead only the rows that are known', () => {
    expect(sourceRows({ landingPage: '/', device: null })).toEqual([['Came from', 'Direct'], ['Landing page', '/']])
    expect(sourceRows(null)).toEqual([])
  })
})

describe('the collection', () => {
  it('has a read-only Source group in the sidebar', () => {
    const group = Enquiries.fields.find((f) => 'name' in f && f.name === 'source') as any
    expect(group?.admin?.position).toBe('sidebar')
    expect(group.fields.map((f: any) => f.name)).toEqual(['landingPage', 'referrer', 'utmSource', 'utmMedium', 'utmCampaign', 'device'])
    expect(group.fields.every((f: any) => f.admin?.readOnly)).toBe(true)
  })
})
