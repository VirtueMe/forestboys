<template>
  <SourceView v-if="source" :source="source" :sections="savedSections" :referrers="referrers" />
</template>

<script setup lang="ts">
/**
 * A Source in the review preview (the route's :slug carries the Source's id). Loads itself, since no
 * DetailPage drives it. What refers to a Source that is being created is the bundle's edge list, under
 * the preview.
 */
import { inject, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import SourceView from '@/components/SourceView.vue'
import { useSourceData } from '@/composables/useSourceData.ts'
import { SourceDataKey } from '@/composables/proposalDataInjection.ts'

const props = defineProps<{ slug?: string }>()
const route = useRoute()

const { source, savedSections, referrers, loadSource } = inject(SourceDataKey, () => useSourceData(), true)

onMounted(() => {
  loadSource(props.slug ?? String(route.params.slug))
    .catch(err => console.error('[SourcePreviewBody] load failed:', err))
})
</script>
