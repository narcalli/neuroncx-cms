import type { FileScanner, ScanResult, ScannedFile } from '@/plugins/agencyContent/scanning'

/**
 * A stand-in scanner for tests: answers from a function, or throws. Kept out
 * of src, so it is never in the site's build, and marked testOnly, so the
 * plugin refuses to start with it unless NODE_ENV is 'test'.
 */
export const fakeScanner = (answer: (file: ScannedFile) => ScanResult | undefined | Promise<ScanResult | undefined>): FileScanner => ({
  name: 'fake scanner (tests only)',
  testOnly: true,
  check: async (file) => (await answer(file)) as ScanResult,
})
