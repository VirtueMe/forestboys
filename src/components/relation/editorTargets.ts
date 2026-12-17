/**
 * The options an editor chooses from in a relation editor. They are read through an editor-only named query
 * (`picker.*`, functions/_queries/picker.ts), and only an editor's browser asks for them: a visitor opens the same
 * pages and never sees an editor, so the request is not sent and the list is empty.
 */

import { audienceFor } from '@/composables/cacheFreshness.ts'
import { currentRole, ensureUser } from '@/composables/useAuth.ts'
import { readQuery } from '@/composables/useNeo4j.ts'
import type { RelationTarget } from './RelationStrategy.ts'

export function pickerTargets(name: string): () => Promise<RelationTarget[]> {
  return async () => {
    await ensureUser()
    return audienceFor(currentRole()) === 'editor' ? readQuery<RelationTarget>(name) : []
  }
}
