<template>
  <span class="changed-badge" data-testid="changed-badge">Endret</span>
</template>

<script setup lang="ts">
/** The mark of a published page with edits waiting, in a list an editor sees (#543). */
</script>

<style scoped>
.changed-badge {
  display: inline-block;
  padding: 0 var(--space-xs);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--ink-soft);
  border: 1px solid var(--ink-soft);
  border-radius: var(--radius-sm);
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
