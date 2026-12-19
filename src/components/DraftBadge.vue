<template>
  <span class="draft-badge" data-testid="draft-badge">Utkast</span>
</template>

<script setup lang="ts">
/** The mark of a draft in a list an editor sees (#373): visitors never get a draft, so they never see this. */
</script>

<style scoped>
.draft-badge {
  display: inline-block;
  padding: 0 var(--space-xs);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--faded-red);
  border: 1px solid var(--faded-red);
  border-radius: var(--radius-sm);
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
