/** POST /api/admin/organization/:slug/publish — give the graph the saved edits (functions/_lib/working-endpoints.ts). */

import { workingPublish } from '~/_lib/working-endpoints.ts'

export const onRequestPost = workingPublish('organization')
