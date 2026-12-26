<template>
  <p v-if="state" class="entity-state" :class="`is-${state}`" data-testid="state-badge">
    {{ state === 'draft' ? 'Utkast' : 'Publisert' }}
  </p>
</template>

<script setup lang="ts">
/**
 * The page's state under its title, for those who may edit (#522). It is not a button and is not drawn as one. The state
 * is what PublishControl, in the edit header, has read: nothing shows until then, and nothing in a proposal preview.
 */
import { computed, inject } from 'vue'
import { mayEdit } from '@/composables/useAuth.ts'
import { useDetailSlug } from '@/composables/useDetailSlug.ts'
import { ProposalPreviewKey } from '@/composables/proposalDataInjection.ts'
import { entityStates, stateKey } from '@/composables/entityStates.ts'

const props = defineProps<{
  /** The URL kind, as AdminViewTabs has it. */
  kind: string
  /** The entity's slug, when the page does not take it from the URL. */
  slug?: string
}>()

const detailSlug = useDetailSlug()
const inProposalPreview = inject(ProposalPreviewKey, false)
const state = computed(() => mayEdit() && !inProposalPreview
  ? entityStates.get(stateKey(props.kind, props.slug ?? detailSlug.value))
  : undefined)
</script>

<style scoped>
.entity-state {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  margin: var(--space-xs) 0;
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink-soft);
}
.entity-state::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1px solid currentcolor;
}
.entity-state.is-draft::before {
  background: var(--faded-red);
  border-color: var(--faded-red);
}
</style>
