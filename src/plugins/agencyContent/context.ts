/**
 * Marks the plugin's own writes on req.context. Hooks that guard what
 * people may do (status moves, the live version of an agency article)
 * let these through: the agency endpoints, the accept steps and the
 * automatic job have already checked their own rules.
 */
export const SERVER_WRITE = 'agencyContentServerWrite'

/** The automatic job (spec section 7.2), the one writer that may publish without an admin. */
export const AUTOMATIC_JOB = 'agencyContentAutomaticJob'

export const serverContext = (extra: Record<string, unknown> = {}) => ({ [SERVER_WRITE]: true, ...extra })

export const isServerWrite = (context: Record<string, unknown> | undefined): boolean => context?.[SERVER_WRITE] === true
export const isAutomaticJob = (context: Record<string, unknown> | undefined): boolean => context?.[AUTOMATIC_JOB] === true
