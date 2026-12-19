<template>
  <div class="transport-page">
    <!-- Search -->
    <div class="search-wrap">
      <input
        v-model="query"
        class="search-input"
        type="search"
        placeholder="Søk etter fremkomstmiddel…"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
      />
      <DraftFilter class="draft-row" />
    </div>

    <!-- Virtual scroll container -->
    <div
      ref="containerRef"
      class="scroll-container"
      @scroll="scrollTop = ($event.target as HTMLElement).scrollTop"
    >
      <div v-if="loading" class="status">Laster fremkomstmidler…</div>

      <div v-else-if="filtered.length === 0 && (query.length >= 2 || drafts.narrowing.value)" class="status">
        <template v-if="query.length >= 2">Ingen treff for «{{ query }}»</template><template v-else>Ingen treff.</template>
      </div>

      <div v-else :style="{ height: totalHeight + 'px', position: 'relative' }">
        <div :style="{ transform: `translateY(${offsetY}px)` }">
          <RouterLink
            v-for="item in visibleItems"
            :key="item.slug"
            :to="`/transport/${item.slug}`"
            class="transport-row"
          >
            <img
              v-if="item.thumbnailUrl"
              :src="`${item.thumbnailUrl?.replace(/\?.*$/, '')}?w=80&h=80&fit=crop&auto=format`"
              class="transport-thumb"
              loading="lazy"
              alt=""
            />
            <span v-else class="transport-thumb-placeholder"></span>
            <span class="transport-name">{{ item.name }}</span>
            <span v-if="item.type" class="transport-type">{{ item.type }}</span>
          </RouterLink>
        </div>
      </div>
    </div>

    <!-- Count bar -->
    <div class="count-bar">
      <span v-if="query.length >= 2 || drafts.narrowing.value">
        Viser {{ fmt(filtered.length) }} av {{ fmt(transport.length) }} fremkomstmidler
      </span>
      <span v-else>Viser {{ fmt(transport.length) }} fremkomstmidler</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useLocationCache } from '../composables/useLocationCache.ts'
import { useDraftFilter } from '../composables/useDraftFilter.ts'
import DraftFilter from '../components/DraftFilter.vue'

const { transport, loading, init, refreshIfStale } = useLocationCache()
const drafts = useDraftFilter()

// Kept alive: a draft made or edited elsewhere shows when the list is shown again, not only after a reload.
onActivated(() => { void refreshIfStale() })

onMounted(async () => {
  await init()
  if (containerRef.value) {
    ro = new ResizeObserver(entries => {
      containerHeight.value = entries[0].contentRect.height
    })
    ro.observe(containerRef.value)
  }
})

// ── Search ────────────────────────────────────────────────────
const query = ref('')

const filtered = computed(() => {
  const listed = drafts.apply(transport.value)
  if (query.value.length < 2) return listed
  const q = query.value.toLowerCase()
  return listed.filter(t =>
    t.name.toLowerCase().includes(q) ||
    (t.type ?? '').toLowerCase().includes(q),
  )
})

watch(query, () => {
  scrollTop.value = 0
  if (containerRef.value) containerRef.value.scrollTop = 0
})

// ── Virtual scroll ────────────────────────────────────────────
const ITEM_HEIGHT = 64
const BUFFER      = 5
const scrollTop       = ref(0)
const containerHeight = ref(0)
const containerRef    = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null

const visibleRange = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / ITEM_HEIGHT) - BUFFER)
  const end   = Math.min(
    filtered.value.length,
    Math.ceil((scrollTop.value + containerHeight.value) / ITEM_HEIGHT) + BUFFER,
  )
  return { start, end }
})

const visibleItems  = computed(() => filtered.value.slice(visibleRange.value.start, visibleRange.value.end))
const totalHeight   = computed(() => filtered.value.length * ITEM_HEIGHT)
const offsetY       = computed(() => visibleRange.value.start * ITEM_HEIGHT)

onUnmounted(() => ro?.disconnect())

function fmt(n: number): string {
  return n.toLocaleString('nb-NO')
}
</script>

<style scoped>
.transport-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--paper);
}

.transport-page > * {
  width: 100%;
  max-width: 1320px;
}

/* ── Search ─────────────────────────────────────────────────── */
.search-wrap {
  flex-shrink: 0;
  padding: 10px 12px;
  border-bottom: 1px solid var(--rule);
  background: var(--paper-raised);
}

.draft-row { margin-top: 8px; }

.search-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: 6px;
  font-size: 13px;
  color: var(--ink);
  outline: none;
  box-sizing: border-box;
  -webkit-appearance: none;
}
.search-input::placeholder { color: var(--muted); }
.search-input:focus { border-color: var(--focus); }

/* ── Scroll container ───────────────────────────────────────── */
.scroll-container {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--paper-raised);
}

/* ── Status ─────────────────────────────────────────────────── */
.status {
  padding: 32px 20px;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
}

/* ── Transport row ──────────────────────────────────────────── */
.transport-row {
  display: flex;
  align-items: center;
  height: 64px;
  padding: 0 14px;
  gap: 10px;
  text-decoration: none;
  color: var(--ink);
  border-bottom: 1px solid var(--rule);
  box-sizing: border-box;
  transition: background 0.1s;
}
.transport-row:hover { background: var(--paper); }

.transport-thumb {
  width: 44px;
  height: 44px;
  object-fit: cover;
  border-radius: 3px;
  flex-shrink: 0;
}

.transport-thumb-placeholder {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.transport-name {
  flex: 1;
  font-size: 13px;
  font-weight: 600;
  color: var(--focus);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.transport-type {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  flex-shrink: 0;
}

/* ── Count bar ──────────────────────────────────────────────── */
.count-bar {
  flex-shrink: 0;
  padding: 6px 14px;
  background: var(--paper-raised);
  border-top: 1px solid var(--rule);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--muted);
}
</style>
