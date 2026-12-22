<template>
  <div class="source-row">
    <slot></slot>
    <RouterLink
      v-if="id && hasSourcePage(type ?? null)"
      :to="sourcePagePath(id)"
      class="source-about"
      :aria-label="`Om kilden: ${title || id}`"
    >
      Om kilden
    </RouterLink>
  </div>
</template>

<script setup lang="ts">
/**
 * One source in a list of links. The slot is the link out to the source itself, styled by the list that
 * holds it; beside it, «Om kilden» leads to the source's own page (#179).
 */
import { RouterLink } from 'vue-router'
import { hasSourcePage, sourcePagePath } from '@/utils/sourcePath.ts'

defineProps<{ id?: string | null; type?: string | null; title?: string | null }>()
</script>

<style scoped>
.source-row { display: flex; align-items: center; gap: var(--space-sm); min-width: 0; }
.source-row > :slotted(:first-child) { flex: 1; min-width: 0; }
.source-about {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  margin-left: var(--space-sm);
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink-soft);
  text-decoration: underline;
}
.source-about:hover { color: var(--ink); }
.source-about:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
</style>
