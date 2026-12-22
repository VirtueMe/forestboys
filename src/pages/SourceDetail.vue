<template>
  <DetailPage
    :load="loadSource"
    :reset="resetSource"
    :not-found="!shown"
    not-found-text="Kilde ikke funnet."
    page-class="source-detail"
  >
    <SourceView v-if="shown" :source="shown" :sections="savedSections" :referrers="referrers" />
  </DetailPage>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import DetailPage from '@/components/DetailPage.vue'
import SourceView from '@/components/SourceView.vue'
import { useSourceData } from '@/composables/useSourceData.ts'
import { hasSourcePage } from '@/utils/sourcePath.ts'

const { source, savedSections, referrers, loadSource, resetSource } = useSourceData()

const shown = computed(() => source.value && hasSourcePage(source.value.type) ? source.value : null)
</script>
