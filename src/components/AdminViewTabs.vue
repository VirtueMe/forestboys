<template>
  <div v-if="isAdmin && !inProposalPreview" class="admin-tabs">
    <button
      type="button"
      class="admin-tab"
      :class="{ active: modelValue === 'preview' }"
      @click="emit('update:modelValue', 'preview')"
    >
      Forhåndsvisning
    </button>
    <button
      type="button"
      class="admin-tab"
      :class="{ active: modelValue === 'edit' }"
      :disabled="incomplete"
      :title="incomplete ? 'Redigering er slått av til alt er lastet' : undefined"
      @click="emit('update:modelValue', 'edit')"
    >
      Rediger
    </button>
    <button
      v-if="(proposalCount && proposalCount > 0) || proposalRunning"
      type="button"
      class="admin-tab"
      :class="{ active: modelValue === 'proposals' }"
      @click="emit('update:modelValue', 'proposals')"
    >
      Forslag<span v-if="proposalCount"> ({{ proposalCount }})</span>
      <span v-if="proposalRunning" class="tab-spinner" aria-label="Forslag jobber" title="Forslag jobber">⏳</span>
    </button>
    <button
      v-if="historyKind && entitySlug && entitySlug !== 'new'"
      type="button"
      class="admin-tab"
      :class="{ active: modelValue === 'history' }"
      @click="emit('update:modelValue', 'history')"
    >
      Historikk
    </button>
    <PublishControl v-if="kind && entitySlug" :kind="kind" :slug="entitySlug" />
    <DuplicateButton v-if="kind && entitySlug" :kind="kind" :slug="entitySlug" @duplicated="emit('update:modelValue', 'edit')" />
    <DeleteButton v-if="kind && entitySlug" :kind="kind" :slug="entitySlug" />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, watch } from 'vue'
import { mayEdit } from '@/composables/useAuth.ts'
import { ProposalPreviewKey } from '@/composables/proposalDataInjection.ts'
import { useDetailSlug } from '@/composables/useDetailSlug.ts'
import { useFailedParts } from '@/composables/useFailedParts.ts'
import PublishControl from '@/components/PublishControl.vue'
import DuplicateButton from '@/components/DuplicateButton.vue'
import DeleteButton from '@/components/DeleteButton.vue'
import { isWorkingKind } from '@/utils/workingCopy.ts'

export type AdminViewMode = 'preview' | 'edit' | 'proposals' | 'history'

const props = defineProps<{
  modelValue: AdminViewMode
  proposalCount?: number
  proposalRunning?: boolean
  /** The URL kind of the entity (`person`, `event`, …): with it the header shows the state and Publish / Unpublish (#373). */
  kind?: string
  /** The entity's slug, when the page does not take it from the URL. */
  slug?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [mode: AdminViewMode] }>()

const detailSlug = useDetailSlug()
const entitySlug = computed(() => props.slug ?? detailSlug.value)

const historyKind = computed(() => props.kind && isWorkingKind(props.kind) ? props.kind : null)
const isAdmin = computed(() => mayEdit())
const inProposalPreview = inject(ProposalPreviewKey, false)

// A list that failed to load comes back empty; saved from the editor it would replace the real one (#514). Every way into the
// edit mode (the tab, a create, a recovered draft, a link that expands an event) ends in `modelValue`, so it is shut here.
const { incomplete } = useFailedParts()
watch([() => props.modelValue, incomplete], ([mode, off]) => {
  if (off && mode === 'edit') emit('update:modelValue', 'preview')
}, { immediate: true })
</script>

<style scoped>
.admin-tabs {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--space-md);
  background: var(--paper-raised);
  border-bottom: 1px solid var(--rule);
  box-shadow: var(--shadow-sm);
}

.admin-tab {
  padding: var(--space-sm) var(--space-md);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--muted);
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  cursor: pointer;
}

.admin-tab:disabled { opacity: 0.5; cursor: not-allowed; }

.admin-tab.active {
  color: var(--ink);
  border-bottom-color: var(--faded-red);
}

/* Three tabs in one row on a phone: a wider row makes the whole pane scroll sideways. */
@media (max-width: 600px) {
  .admin-tabs { padding-inline: var(--space-sm); }
  .admin-tab  { padding-inline: var(--space-xs); }
}

.tab-spinner {
  display: inline-block;
  margin-left: 6px;
  animation: tab-spin 1.6s linear infinite;
  font-size: 0.85em;
}
@keyframes tab-spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}
</style>
