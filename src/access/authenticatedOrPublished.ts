import type { Access } from 'payload'

import { isStaff } from './staff'

export const authenticatedOrPublished: Access = ({ req }) => {
  if (isStaff(req)) {
    return true
  }

  return {
    _status: {
      equals: 'published',
    },
  }
}
