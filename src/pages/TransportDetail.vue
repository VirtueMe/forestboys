<template>
  <DetailPage
    ref="detail"
    :load="loadTransport"
    :reset="resetTransport"
    :not-found="!transport"
    not-found-text="Fremkomstmiddel ikke funnet."
    page-class="transport-detail"
  >
    <template v-if="transport">
      <TransportHeader
        :name="displayName"
        :type="displayType"
        :unit="displayUnit"
        :regser="displayRegser"
        :reserve="displayReserve"
      >
        <template #state><EntityStateMarker kind="transport" /></template>
      </TransportHeader>

      <AdminViewTabs :key="published" v-model="mode" kind="transport" :proposal-count="bundlesPanel.openBundles.value.length" />
      <WorkingCopyBar v-if="!isProposalPreview" :working="working" @done="onWorkingDone" />
      <HistoryPanel
        v-if="mode === 'history' && !isProposalPreview"
        kind="transport"
        :slug="transportSlug ?? ''"
        @restored="onWorkingDone(transportSlug ?? '', transportSlug ?? '')"
      />

      <template v-if="mode === 'proposals' && bundlesPanel.currentBundle.value">
        <BundleReviewPanel
          :key="bundlesPanel.currentBundle.value.bundleId"
          :bundle-id="bundlesPanel.currentBundle.value.bundleId"
          :older-bundle="bundlesPanel.olderBundle.value"
          :newer-bundle="bundlesPanel.newerBundle.value"
          @deleted="bundlesPanel.onBundleDeleted"
          @navigate="bundlesPanel.onBundleNavigate"
        />
      </template>

      <TransportEditPane
        v-show="mode === 'edit'"
        ref="editPane"
        :slug="transportSlug"
        :transport="transport"
        :saved-sections="savedSections"
        :crew-entries="crew"
        :crew-targets="crewTargets"
        :create-mode="isCreate"
        :pending-description="pendingDescription"
        :send="working.send"
        :pending-slug="working.state.newSlug"
        @saved-scalar="onScalarSaved"
        @saved-sections="onSectionsSaved"
        @created="onCreated"
      />

      <TransportViewPane
        v-show="mode !== 'proposals' && mode !== 'history'"
        :preview-sections="previewSections"
        :legacy-description="transport.description"
        :legacy-links-json="transport.links"
        :crew="crew"
        :events="events"
        :external-refs="externalRefs"
        :gallery-images="galleryImages"
        :hide-editable="mode === 'edit'"
      />
    </template>
  </DetailPage>
</template>

<script setup lang="ts">
import EntityStateMarker from '../components/EntityStateMarker.vue'
import WorkingCopyBar from '../components/WorkingCopyBar.vue'
import HistoryPanel from '../components/HistoryPanel.vue'
import { useWorkingPage } from '../composables/useWorkingPage.ts'
import { computed, ref, useTemplateRef, inject, watch } from 'vue'
import { useTransportData, type TransportNode } from '../composables/useTransportData.ts'
import { TransportDataKey } from '../composables/proposalDataInjection.ts'
import { useDetailCreateMode } from '../composables/useDetailCreateMode.ts'
import { useAuth } from '../composables/useAuth.ts'
import { useEntityBundles } from '../composables/useEntityBundles.ts'
import DetailPage from '../components/DetailPage.vue'
import AdminViewTabs from '../components/AdminViewTabs.vue'
import BundleReviewPanel from '../components/BundleReviewPanel.vue'
import type { Section } from '../components/SectionsEditor.vue'
import TransportHeader   from '../components/transport/TransportHeader.vue'
import TransportEditPane from '../components/transport/TransportEditPane.vue'
import TransportViewPane from '../components/transport/TransportViewPane.vue'
import type { TransportDraft } from '../components/transport/TransportScalarEditor.vue'
import { TransportCrewStrategy } from '../components/relation/crewStrategies.ts'
import type { RelationTarget } from '../components/relation/RelationStrategy.ts'
import { isTransportKind } from '../utils/transportKind.ts'

const { user } = useAuth()
const isAdminTransport = computed(() => user.value?.role === 'admin')

const { slug: transportSlug, isCreate, mode, pendingDescription, onCreated, clearPending } =
  useDetailCreateMode({ kind: 'transport', pathPrefix: '/transport' })

const bundlesPanel = useEntityBundles({
  kind:    'Transport',
  slug:    transportSlug,
  isAdmin: isAdminTransport,
})
bundlesPanel.focusOnHash(mode)

function onSectionsSaved(sections: Section[]) {
  savedSections.value = sections
  clearPending()
}

const {
  transport, savedSections,
  crew, events, externalRefs, galleryImages,
  loadTransport, resetTransport,
  working,
} = inject(TransportDataKey, () => useTransportData(), true)

const detail = useTemplateRef<{ refresh(): Promise<void> }>('detail')

const { isProposalPreview, published, onWorkingDone } = useWorkingPage({
  working, detail, pathPrefix: '/transport', slug: () => transportSlug.value,
})

// Person picker for the Mannskap editor — admins only, loaded once.
const crewTargets = ref<RelationTarget[]>([])
watch(isAdminTransport, async (admin) => {
  if (!admin || crewTargets.value.length) return
  try { crewTargets.value = await TransportCrewStrategy.fetchTargets() } catch { /* picker stays empty */ }
}, { immediate: true })

const editPane = useTemplateRef<{
  scalarDraft: TransportDraft | null
  scalarDirty: boolean
  descDraft:   Section[]
  descDirty:   boolean
} | null>('editPane')

function onScalarSaved(out: Partial<TransportNode>) {
  if (!transport.value) return
  if (out.name    !== undefined) transport.value.name    = out.name ?? ''
  if (out.type    !== undefined) transport.value.type    = out.type    ?? null
  if (out.kind    !== undefined) transport.value.kind    = isTransportKind(out.kind) ? out.kind : null
  if (out.unit    !== undefined) transport.value.unit    = out.unit    ?? null
  if (out.regser  !== undefined) transport.value.regser  = out.regser  ?? null
  if (out.reserve !== undefined) transport.value.reserve = out.reserve ?? null
}

function pick(field: keyof TransportDraft, fallback: string | null | undefined): string {
  const ed = editPane.value
  if (ed?.scalarDirty && ed.scalarDraft) return ed.scalarDraft[field]
  return fallback ?? ''
}
const displayName    = computed(() => pick('name',    transport.value?.name))
const displayType    = computed(() => pick('type',    transport.value?.type))
const displayUnit    = computed(() => pick('unit',    transport.value?.unit))
const displayRegser  = computed(() => pick('regser',  transport.value?.regser))
const displayReserve = computed(() => pick('reserve', transport.value?.reserve))

const previewSections = computed<Section[]>(() =>
  editPane.value?.descDirty ? editPane.value.descDraft : savedSections.value,
)
</script>
