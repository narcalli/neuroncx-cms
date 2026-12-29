import { afterEach, describe, expect, it, vi } from 'vitest'

import { publicAddressOnly } from '@/plugins/agencyContent/publishedUrl'
import { neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'

/**
 * The address an agency is given for its published article comes from the
 * public website address in config (NEXT_PUBLIC_SITE_URL). In production it
 * is never localhost, a private address or plain http: then it is null, and
 * the error is logged. Outside production (tests, local work) any address
 * goes.
 */

afterEach(() => vi.unstubAllEnvs())
const post = { slug: 'how-to-apply' }

describe('publishedUrl', () => {
  it('uses the public website address from config', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://neuroncx.ai/')
    vi.stubEnv('NODE_ENV', 'production')
    expect(publicAddressOnly(neuroncxAgencyOptions().publishedUrl!)(post)).toBe('https://neuroncx.ai/posts/how-to-apply')
  })

  it('never gives localhost, a private address or plain http in production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const site of ['http://localhost:3000', 'https://localhost', 'http://127.0.0.1:3000', 'https://[::1]', 'https://0.0.0.0', 'http://neuroncx.ai', 'https://cms.local', 'https://10.0.0.5', 'https://192.168.1.2', 'not a url', '']) {
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', site)
      expect(publicAddressOnly(neuroncxAgencyOptions().publishedUrl!)(post), site).toBeNull()
    }
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined)
    expect(publicAddressOnly(neuroncxAgencyOptions().publishedUrl!)(post)).toBeNull()
    expect(errors).toHaveBeenCalled()
  })

  it('takes any address outside production', () => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000')
    expect(publicAddressOnly(neuroncxAgencyOptions().publishedUrl!)(post)).toBe('http://localhost:3000/posts/how-to-apply')
  })

  it('also guards an address a site works out some other way', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(publicAddressOnly(() => 'http://localhost:3000/x')(post)).toBeNull()
    expect(publicAddressOnly(() => 'https://dsu.edu.in/news/x')(post)).toBe('https://dsu.edu.in/news/x')
    expect(publicAddressOnly(() => null)(post)).toBeNull()
  })
})
