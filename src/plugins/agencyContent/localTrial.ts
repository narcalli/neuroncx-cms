import type { FileScanner } from './scanning'

/** A database on this machine only: mongodb://127.0.0.1, localhost or [::1]. Never mongodb+srv. */
export const isLocalDatabase = (url: string | undefined): boolean => /^mongodb:\/\/(?:[^@/]*@)?(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(url ?? '')

/**
 * A stand-in scanner for trying the agency API on this machine, by the name
 * the agency gave the file: a name with "infected" in it is infected, one
 * with "pending" stays pending (so a scan that never finishes can be tried),
 * any other is clean. Marked localOnly: the plugin refuses it in production.
 */
export const localNameScanner = (): FileScanner => ({
  name: 'local trial scanner (by file name)',
  localOnly: true,
  check: async (file) => {
    const name = String(file.originalName ?? '').toLowerCase()
    if (name.includes('infected')) return { verdict: 'infected', detail: 'Local trial: the file name says infected.' }
    if (name.includes('pending')) return { verdict: 'pending', detail: 'Local trial: the file name says pending.' }
    return { verdict: 'clean', detail: 'Local trial: no "infected" or "pending" in the file name.' }
  },
})
