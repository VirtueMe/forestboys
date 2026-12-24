/** What the working-copy endpoints share: the ETag an editor's page sends, and the answers. */

import type { WorkingFailure } from './person-working.ts'

export const ETAG_HEADER = 'X-Working-Etag'

/** The copy the page was looking at; null when there was none. */
export const seenEtag = (request: Request): string | null => request.headers.get(ETAG_HEADER) || null

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

export const failed = ({ status, ...body }: WorkingFailure) => json(body, status)
