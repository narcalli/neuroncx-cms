import type { Payload } from 'payload'

/**
 * Once any task runs on a schedule (this plugin's scan check and clean-up
 * do), Payload adds a payload-jobs-stats global with its default access, so
 * anyone signed in could read it and rewrite when each schedule last ran
 * (payload 3.84.1, queues/config/global.js). Payload reads and writes it
 * through the database adapter (queues/operations/handleSchedules), so
 * nobody needs the API. It is added after plugins run, so this closes it on
 * init, on any site that installs the plugin.
 */
export const closeJobsStats = (payload: Payload) => {
  const stats = payload.config.globals.find((g) => g.slug === 'payload-jobs-stats')
  if (stats) stats.access = { ...stats.access, read: () => false, update: () => false, readVersions: () => false, readDrafts: () => false } as typeof stats.access
}
