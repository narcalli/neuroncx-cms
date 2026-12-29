import { spawnSync } from 'child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'

import { describe, expect, it } from 'vitest'

/**
 * scripts/check-env.mjs: each required name reported as set or missing, a
 * non-zero exit when one is missing, the production checks, and the values
 * that must match, all without printing a value.
 */

const script = path.resolve(__dirname, '../../scripts/check-env.mjs')
const run = (env: Record<string, string>, ...args: string[]) => {
  const res = spawnSync(process.execPath, [script, ...args], { env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...env } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' })
  return { code: res.status, out: `${res.stdout}${res.stderr}` }
}
const line = (out: string, name: string) => out.split('\n').find((l) => l.startsWith(`${name} `)) ?? ''

const CMS: Record<string, string> = Object.fromEntries(
  [
    'DATABASE_URL', 'PAYLOAD_SECRET', 'PREVIEW_SECRET', 'REVALIDATE_SECRET', 'CRON_SECRET', 'ENQUIRY_SECRET', 'S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY',
    'SES_FROM_ADDRESS', 'SES_TO_ADDRESS', 'NCX_LEAD_URL', 'NCX_LEAD_TOKEN', 'NCX_SYNC_URL', 'NCX_SYNC_KEY', 'WA_API_KEY',
    'AGENCY_FILES_BUCKET', 'AGENCY_FILES_REGION', 'AGENCY_FILES_ACCESS_KEY_ID', 'AGENCY_FILES_SECRET_ACCESS_KEY',
  ].map((n) => [n, `zz-secret-value-of-${n}`]),
)
const urls = { NEXT_PUBLIC_SERVER_URL: 'https://cms.example.test', NEXT_PUBLIC_SITE_URL: 'https://www.example.test', NCX_SITE_URL: 'https://www.example.test' }

describe('scripts/check-env.mjs', () => {
  it('reports every name as set, and never prints a value', () => {
    const { code, out } = run({ ...CMS, ...urls })
    expect(code, out).toBe(0)
    expect(line(out, 'CRON_SECRET')).toMatch(/required\s+set\s/)
    expect(line(out, 'AGENCY_SCAN_PROVIDER')).toMatch(/optional\s+missing/)
    for (const v of [...Object.values(CMS), ...Object.values(urls)]) expect(out).not.toContain(v)
  })

  it('fails and names what is missing', () => {
    const { ENQUIRY_SECRET: _e, CRON_SECRET: _c, ...rest } = CMS
    const { code, out } = run({ ...rest, ...urls, CRON_SECRET: '   ' })
    expect(code).toBe(1)
    expect(line(out, 'ENQUIRY_SECRET')).toMatch(/missing/)
    expect(line(out, 'CRON_SECRET')).toMatch(/missing/)
  })

  it('in production, refuses localhost or plain http addresses and a debug switch left on', () => {
    expect(run({ ...CMS, ...urls }, '--production').code).toBe(0)
    const local = run({ ...CMS, ...urls, NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }, '--production')
    expect(local.code).toBe(1)
    expect(line(local.out, 'NEXT_PUBLIC_SITE_URL')).toMatch(/not a public https address/)
    expect(local.out).not.toContain('localhost:3000')
    expect(run({ ...CMS, ...urls, NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }).code).toBe(0)
    const debug = run({ ...CMS, ...urls, RAG_DEBUG_SHEET: 'true' }, '--production')
    expect(debug.code).toBe(1)
    expect(line(debug.out, 'RAG_DEBUG_SHEET')).toMatch(/must be off/)
  })

  it('compares the values that must match the website, by hash only', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'zz-check-env-'))
    const website = path.join(dir, '.env')
    writeFileSync(
      website,
      [`PREVIEW_SECRET=${CMS.PREVIEW_SECRET}`, `REVALIDATE_SECRET=${CMS.REVALIDATE_SECRET}`, 'ENQUIRY_SECRET="a-different-one"', `NEXT_PUBLIC_SERVER_URL=${urls.NEXT_PUBLIC_SITE_URL}/`, `NEXT_PUBLIC_PAYLOAD_URL=${urls.NEXT_PUBLIC_SERVER_URL}`].join('\n'),
    )
    const { code, out } = run({ ...CMS, ...urls }, `--match=${website}`)
    expect(code).toBe(1)
    expect(out).toMatch(/PREVIEW_SECRET = PREVIEW_SECRET: same/)
    expect(out).toMatch(/ENQUIRY_SECRET = ENQUIRY_SECRET: DIFFERENT/)
    expect(out).toMatch(/NEXT_PUBLIC_SITE_URL = NEXT_PUBLIC_SERVER_URL: same/)
    expect(out).not.toContain('a-different-one')
    for (const v of Object.values(CMS)) expect(out).not.toContain(v)
  })

  it('names nothing the Amplify build leaves out, and lets no debug switch through', () => {
    // amplify.yml copies only allowlisted names into .env.production; anything else never reaches the CMS.
    const allow = [...readFileSync(path.resolve(__dirname, '../../amplify.yml'), 'utf8').matchAll(/-e '\^([A-Z0-9_]+=?)'/g)].map((m) => m[1])
    const passes = (name: string) => allow.some((p) => (p.endsWith('=') ? name === p.slice(0, -1) : name.startsWith(p)))
    const listed = run({}, '--list').out.trim().split(/\r?\n/).map((l) => l.split('\t'))
    expect(listed.length).toBeGreaterThan(25)
    for (const [name, need] of listed) expect(passes(name), `${name} (${need})`).toBe(need !== 'off')
  })

  it('checks the website names too', () => {
    const { code, out } = run({ NEXT_PUBLIC_SERVER_URL: 'https://www.example.test' }, '--site=website')
    expect(code).toBe(1)
    expect(line(out, 'CMS_PREVIEW_API_KEY')).toMatch(/missing/)
    expect(line(out, 'NEXT_PUBLIC_SERVER_URL')).toMatch(/set/)
  })
})
