<template>
  <DetailPage
    ref="detail"
    :load="loadStation"
    :reset="resetStation"
    :not-found="!station"
    not-found-text="Stasjon ikke funnet."
    page-class="station-detail"
  >
    <template v-if="station">
      <StationHeader
        :name="displayName"
        :names="names"
        :type="displayType"
        :category="displayCategory"
        :active-from="displayActiveFrom"
        :active-to="displayActiveTo"
        :lat="displayLat"
        :lng="displayLng"
      >
        <template #state><EntityStateMarker kind="station" /></template>
      </StationHeader>

      <AdminViewTabs :key="published" v-model="mode" kind="station" :proposal-count="bundlesPanel.openBundles.value.length" />
      <WorkingCopyBar v-if="!isProposalPreview" :working="working" @done="onWorkingDone" />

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

      <StationEditPane
        v-show="mode === 'edit'"
        ref="editPane"
        :slug="stationSlug"
        :station="station"
        :saved-sections="savedSections"
        :saved-names="names"
        :stay-entries="people"
        :stay-targets="stayTargets"
        :create-mode="isCreate"
        :pending-description="pendingDescription"
        :send="working.send"
        :pending-slug="working.state.newSlug"
        @saved-scalar="onScalarSaved"
        @saved-sections="onSectionsSaved"
        @saved-names="onNamesSaved"
        @created="onCreated"
      />

      <StationViewPane
        v-show="mode !== 'proposals'"
        :slug="stationSlug"
        :lat="station.lat"
        :lng="station.lng"
        :names="names"
        :source-refs="station.sourceRefs"
        :preview-sections="previewSections"
        :legacy-description="station.description"
        :legacy-links-json="station.links"
        :people="people"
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
import { computed, ref, useTemplateRef, inject, provide, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { provideChangeMarks } from '../composables/useChangeMarks.ts'
import { PublishElsewhereKey } from '../composables/publishElsewhere.ts'
import WorkingCopyBar from '../components/WorkingCopyBar.vue'
import { useStationData, type StationName, type StationNode } from '../composables/useStationData.ts'
import { StationDataKey, ProposalPreviewKey } from '../composables/proposalDataInjection.ts'
import { useDetailCreateMode } from '../composables/useDetailCreateMode.ts'
import { useAuth } from '../composables/useAuth.ts'
import { useEntityBundles } from '../composables/useEntityBundles.ts'
import DetailPage from '../components/DetailPage.vue'
import AdminViewTabs from '../components/AdminViewTabs.vue'
import BundleReviewPanel from '../components/BundleReviewPanel.vue'
import type { Section } from '../components/SectionsEditor.vue'
import StationHeader   from '../components/station/StationHeader.vue'
import type { StationCategory } from '../utils/stationCategory.ts'
import StationEditPane from '../components/station/StationEditPane.vue'
import StationViewPane from '../components/station/StationViewPane.vue'
import type { StationDraft } from '../components/station/StationScalarEditor.vue'
import { StationStaysStrategy } from '../components/relation/stayStrategies.ts'
import type { RelationTarget } from '../components/relation/RelationStrategy.ts'

const { user } = useAuth()
const isAdminStation = computed(() => user.value?.role === 'admin')

const { slug: stationSlug, isCreate, mode, pendingDescription, onCreated, clearPending } =
  useDetailCreateMode({ kind: 'station', pathPrefix: '/station' })

const bundlesPanel = useEntityBundles({
  kind:    'Station',
  slug:    stationSlug,
  isAdmin: isAdminStation,
})
bundlesPanel.focusOnHash(mode)

function onNamesSaved(saved: StationName[]) {
  names.value = saved
}

function onSectionsSaved(sections: Section[]) {
  savedSections.value = sections
  clearPending()
}

const {
  station, savedSections, names,
  people, events, externalRefs, galleryImages,
  loadStation, resetStation,
  working,
} = inject(StationDataKey, () => useStationData(), true)

const route  = useRoute()
const router = useRouter()
const isProposalPreview = inject(ProposalPreviewKey, false)
const detail = useTemplateRef<{ refresh(): Promise<void> }>('detail')

/** Remounts the header after a publish, which may have published a draft. */
const published = ref(0)
async function onWorkingDone(slug: string) {
  published.value++
  if (slug !== stationSlug.value) await router.replace({ path: `/station/${slug}`, query: route.query, hash: route.hash })
  else await detail.value?.refresh()
}

provide(PublishElsewhereKey, computed(() => !isProposalPreview && working.state.pending))

provideChangeMarks({
  changes: () => isProposalPreview ? [] : working.state.changes,
  async undo(key) {
    const refused = await working.undo(key)
    // Someone else's save refuses the undo: the page then shows theirs.
    if (!refused || refused.moved) await detail.value?.refresh()
    return refused?.error ?? null
  },
})

// Person picker for the Deltakere editor — admins only, loaded once.
const stayTargets = ref<RelationTarget[]>([])
watch(isAdminStation, async (admin) => {
  if (!admin || stayTargets.value.length) return
  try { stayTargets.value = await StationStaysStrategy.fetchTargets() } catch { /* picker stays empty */ }
}, { immediate: true })

const editPane = useTemplateRef<{
  scalarDraft: StationDraft | null
  scalarDirty: boolean
  descDraft:   Section[]
  descDirty:   boolean
} | null>('editPane')

function onScalarSaved(out: Partial<StationNode>) {
  if (!station.value) return
  if (out.name       !== undefined) station.value.name       = out.name ?? ''
  if (out.type       !== undefined) station.value.type       = out.type       ?? null
  if (out.category   !== undefined) station.value.category   = out.category   ?? null
  if (out.sourceRefs !== undefined) station.value.sourceRefs = out.sourceRefs ?? []
  if (out.lat        !== undefined) station.value.lat        = out.lat        ?? null
  if (out.lng        !== undefined) station.value.lng        = out.lng        ?? null
  if (out.activeFrom !== undefined) station.value.activeFrom = out.activeFrom ?? null
  if (out.activeTo   !== undefined) station.value.activeTo   = out.activeTo   ?? null
}

function pickStr(field: Exclude<keyof StationDraft, 'sourceRefs'>, fallback: string | null | undefined): string {
  const ed = editPane.value
  if (ed?.scalarDirty && ed.scalarDraft) return ed.scalarDraft[field]
  return fallback ?? ''
}
function pickCoord(field: 'lat' | 'lng', fallback: number | null | undefined): number | null {
  const ed = editPane.value
  if (ed?.scalarDirty && ed.scalarDraft) {
    const t = ed.scalarDraft[field].trim()
    if (!t) return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return fallback ?? null
}

const displayName       = computed(() => pickStr('name',       station.value?.name))
const displayType       = computed(() => pickStr('type',       station.value?.type))
const displayCategory   = computed(() => (pickStr('category',   station.value?.category) || null) as StationCategory | null)
const displayActiveFrom = computed(() => pickStr('activeFrom', station.value?.activeFrom))
const displayActiveTo   = computed(() => pickStr('activeTo',   station.value?.activeTo))
const displayLat        = computed(() => pickCoord('lat', station.value?.lat))
const displayLng        = computed(() => pickCoord('lng', station.value?.lng))

const previewSections = computed<Section[]>(() =>
  editPane.value?.descDirty ? editPane.value.descDraft : savedSections.value,
)
</script>
