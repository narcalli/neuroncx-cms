import { spawnSync } from 'child_process'
import { readFileSync } from 'fs'
import path from 'path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { agencyContentPlugin } from '@/plugins/agencyContent'
import { isLocalDatabase, localNameScanner } from '@/plugins/agencyContent/localTrial'
import { LOCAL_TRIAL_DIR, localTrial, neuroncxAgencyOptions } from '@/plugins/agencyContent/neuroncx'

/**
 * Trying the agency API on this machine (LOCAL_AGENCY_TRIAL): only with a
 * database on this machine, never in production, never reaching the live
 * CMS, and the site's own settings unchanged when it is not set.
 */

afterEach(() => vi.unstubAllEnvs())
const LOCAL_DB = 'mongodb://127.0.0.1:27017/neuroncx'
const posts = { collections: [{ slug: 'posts', fields: [] }] } as never

describe('LOCAL_AGENCY_TRIAL', () => {
  it('is off unless asked for, and the site keeps its own settings', () => {
    vi.stubEnv('LOCAL_AGENCY_TRIAL', undefined)
    expect(localTrial({ DATABASE_URL: LOCAL_DB, NODE_ENV: 'development' } as never)).toBeNull()
    const o = neuroncxAgencyOptions()
    expect([o.requireApproval, o.requireManualPublish]).toEqual([undefined, undefined])
    expect(o.scanner?.localOnly ?? false).toBe(false)
  })

  it('turns on images, or images with both settings off, on this machine', () => {
    expect(localTrial({ LOCAL_AGENCY_TRIAL: 'images', DATABASE_URL: LOCAL_DB, NODE_ENV: 'development' } as never)).toBe('images')
    vi.stubEnv('DATABASE_URL', LOCAL_DB)
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('LOCAL_AGENCY_TRIAL', 'images')
    const images = neuroncxAgencyOptions()
    expect(images.storage).toEqual({ localDir: LOCAL_TRIAL_DIR })
    expect([images.requireApproval, images.requireManualPublish, images.scanner]).toEqual([undefined, undefined, undefined])
    vi.stubEnv('LOCAL_AGENCY_TRIAL', 'both-off')
    const off = neuroncxAgencyOptions()
    expect(off).toMatchObject({ storage: { localDir: LOCAL_TRIAL_DIR }, requireApproval: false, requireManualPublish: false })
    expect(off.scanner?.localOnly).toBe(true)
    expect(() => agencyContentPlugin(off)(posts)).not.toThrow()
  })

  it('refuses production, a database elsewhere, and an unknown value', () => {
    expect(() => localTrial({ LOCAL_AGENCY_TRIAL: 'both-off', DATABASE_URL: LOCAL_DB, NODE_ENV: 'production' } as never)).toThrow(/cannot be used in production/)
    for (const url of ['mongodb+srv://user:pw@cluster0.example.mongodb.net/neuroncx', 'mongodb://db.example.com:27017/neuroncx', 'mongodb://127.0.0.1.evil.test/x', '', undefined])
      expect(() => localTrial({ LOCAL_AGENCY_TRIAL: 'images', DATABASE_URL: url, NODE_ENV: 'development' } as never), String(url)).toThrow(/database on this machine/)
    expect(() => localTrial({ LOCAL_AGENCY_TRIAL: 'yes', DATABASE_URL: LOCAL_DB } as never)).toThrow(/must be "images" or "both-off"/)
    expect(isLocalDatabase('mongodb://localhost:27018/neuroncx?replicaSet=rs0')).toBe(true)
    expect(isLocalDatabase('mongodb://user:pw@127.0.0.1:27017/x')).toBe(true)
  })

  it('has the plugin refuse the local scanner and local files in production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), storage: undefined, scanner: localNameScanner() })(posts)).toThrow(/this machine only/)
    expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), storage: { localDir: LOCAL_TRIAL_DIR } })(posts)).toThrow(/tests and local development only/)
    vi.stubEnv('NODE_ENV', 'development')
    expect(() => agencyContentPlugin({ ...neuroncxAgencyOptions(), storage: { localDir: LOCAL_TRIAL_DIR }, scanner: localNameScanner() })(posts)).not.toThrow()
  })

  it('never reaches the live CMS: the name is not on the amplify.yml allowlist', () => {
    const allow = [...readFileSync(path.resolve(__dirname, '../../amplify.yml'), 'utf8').matchAll(/-e '\^([A-Z0-9_]+=?)'/g)].map((m) => m[1])
    expect(allow.some((p) => (p.endsWith('=') ? p === 'LOCAL_AGENCY_TRIAL=' : 'LOCAL_AGENCY_TRIAL'.startsWith(p)))).toBe(false)
  })

  it('scans by the file name: infected, pending, otherwise clean', async () => {
    const s = localNameScanner()
    expect((await s.check({ id: '1', filename: 'x.png', originalName: 'campus-INFECTED.png' })).verdict).toBe('infected')
    expect((await s.check({ id: '1', filename: 'x.png', originalName: 'still-pending.png' })).verdict).toBe('pending')
    expect((await s.check({ id: '1', filename: 'x.png', originalName: 'campus.png' })).verdict).toBe('clean')
  })

  it('has the helper script stop before touching a database elsewhere, or in production', () => {
    const script = path.resolve(__dirname, '../../scripts/agency-local.ts')
    const run = (env: Record<string, string>) =>
      spawnSync(process.execPath, ['--import=tsx/esm', script, 'status'], {
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', NODE_OPTIONS: '--no-deprecation', ...env } as unknown as NodeJS.ProcessEnv,
        encoding: 'utf8',
        cwd: path.resolve(__dirname, '../..'),
      })
    const remote = run({ DATABASE_URL: 'mongodb+srv://user:pw@cluster0.example.mongodb.net/neuroncx' })
    expect(remote.status).toBe(1)
    expect(remote.stderr).toMatch(/not a database on this machine.*Nothing was read or written/)
    const prod = run({ DATABASE_URL: LOCAL_DB, NODE_ENV: 'production' })
    expect(prod.status).toBe(1)
    expect(prod.stderr).toMatch(/NODE_ENV is production/)
  })
})
