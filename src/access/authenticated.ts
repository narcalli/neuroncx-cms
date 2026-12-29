import type { AccessArgs } from 'payload'

import type { User } from '@/payload-types'

import { isStaff } from './staff'

type isAuthenticated = (args: AccessArgs<User>) => boolean

/** Staff only (./staff.ts): an account from another auth collection is refused. */
export const authenticated: isAuthenticated = ({ req }) => isStaff(req)
