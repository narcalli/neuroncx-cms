import { s3Storage } from '@payloadcms/storage-s3'
import type { Config, Plugin } from 'payload'

import { hideLinkedApiKeys } from './apiKeys'
import { closeJobsStats } from './internals'
import { ensureOnePostIndex } from './review'
import { agenciesCollection } from './collections/agencies'
import { submissionFilesCollection } from './collections/submissionFiles'
import { submissionsCollection } from './collections/submissions'
import { postFile } from './endpoints/files'
import { submissionEndpoints } from './endpoints/submissions'
import { getTopics } from './endpoints/topics'
import { processTask } from './automatic'
import { agencyTasks } from './jobs'
import { publicAddressOnly } from './publishedUrl'
import { SUBMISSION_FILES } from './slugs'
import { withAgencyMedia } from './media'
import { withAgencyTarget } from './target'
import { settingsOf, type AgencyContentOptions } from './types'
import { agencyUsageCollection, limitCalls } from './usage'

export type { AgencyContentOptions } from './types'

/**
 * The agency content API (agency-content-api-spec.md): agencies send
 * articles and images with an API key; nothing they send is public until
 * the site accepts and publishes it. Everything specific to a site comes in
 * through options, so the plugin moves to another Payload project as it is.
 * It assumes the site's own "signed in" rules already mean staff only
 * (spec section 4): an agency key is an account of its own collection.
 */
export const agencyContentPlugin =
  (given: AgencyContentOptions): Plugin =>
  (incoming) => {
    // The address agencies are given is never a private one in production (publishedUrl.ts).
    const options: AgencyContentOptions = given.publishedUrl ? { ...given, publishedUrl: publicAddressOnly(given.publishedUrl) } : given
    const { storage } = options
    // Files on local disk: for tests and for trying the API on this machine, never in production.
    if (storage && 'localDir' in storage && process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'development') {
      throw new Error('agencyContentPlugin: storage.localDir is for tests and local development only. Set up the private bucket instead.')
    }
    if (options.scanner?.localOnly && (process.env.NODE_ENV === 'production' || !process.env.NODE_ENV)) {
      throw new Error(`agencyContentPlugin: the scanner "${options.scanner.name}" is for trying the API on this machine only.`)
    }

    if (options.scanner?.testOnly && process.env.NODE_ENV !== 'test') {
      throw new Error(`agencyContentPlugin: the scanner "${options.scanner.name}" is for tests only (NODE_ENV=test).`)
    }
    if (!settingsOf(options).requireApproval && !options.scanner) {
      throw new Error('agencyContentPlugin: requireApproval is off, so articles are accepted on arrival, but no scanner is set up. Set up scanning, or leave requireApproval on.')
    }

    const usersSlug = incoming.admin?.user ?? 'users'
    const existing = incoming.collections ?? []
    if (!existing.some((c) => c.slug === options.target.collection)) throw new Error(`agencyContentPlugin: no ${options.target.collection} collection to send accepted articles to.`)
    let config: Config = {
      ...incoming,
      collections: [
        ...existing.map((c) => (c.slug === options.target.collection ? withAgencyTarget(c, options) : c.slug === options.media.collection ? withAgencyMedia(c, options) : c)),
        agenciesCollection(options),
        submissionFilesCollection(options, usersSlug),
        submissionsCollection(options, usersSlug),
        agencyUsageCollection(),
      ],
      endpoints: [...(incoming.endpoints ?? []), getTopics(options, limitCalls), postFile(options, limitCalls), ...submissionEndpoints(options, limitCalls)],
      jobs: { ...incoming.jobs, tasks: [...(incoming.jobs?.tasks ?? []), ...agencyTasks(options), processTask(options)] },
      // API keys, the agencies' and every other collection's, never travel with a linked record (apiKeys.ts).
      onInit: async (payload) => {
        hideLinkedApiKeys(payload)
        closeJobsStats(payload)
        // If existing records break the rule, the index cannot be built: say so, and start anyway (the
        // accept steps still reuse an article's post rather than make another).
        await ensureOnePostIndex(payload, options).catch((err: unknown) =>
          payload.logger.error({ err }, `Agency content: could not build the one-post-per-article index on ${options.target.collection}. Find posts that share an agencySubmission and remove the extra ones.`),
        )
        await incoming.onInit?.(payload)
      },
    }

    // Agency files go to a private bucket of their own, through a second
    // s3Storage: it keeps one client per bucket and only touches the
    // collections it is given (@payloadcms/storage-s3 3.84.1).
    if (storage && 's3' in storage) {
      const { bucket, region, accessKeyId, secretAccessKey } = storage.s3
      config = s3Storage({
        collections: { [SUBMISSION_FILES]: true },
        bucket,
        config: { credentials: { accessKeyId, secretAccessKey }, region },
      })(config) as Config
    }
    return config
  }
