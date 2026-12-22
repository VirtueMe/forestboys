import { ref, computed, watch } from 'vue'

// Mobile bottom drawer: three resting heights, relative to the viewport.
// Shared on purpose: state lives at module level so AppDrawer and MapView see the same drawer.
export type DrawerState = 'peek' | 'half' | 'full'

const PEEK_PX = 64
const FRACTION = { half: 0.4, full: 0.85 } as const
const ORDER: DrawerState[] = ['peek', 'half', 'full']

const state = ref<DrawerState>('half')
const viewportH = ref(typeof window !== 'undefined' ? window.innerHeight : 800)
// While dragging, a live pixel height overrides the resting one.
const dragPx = ref<number | null>(null)
const attached = ref(false)

function restingFor(s: DrawerState): number {
  return s === 'peek' ? PEEK_PX : Math.round(viewportH.value * FRACTION[s])
}

// Where the drawer settles, ignoring any drag in progress (layout reads this).
const restingPx = computed(() => restingFor(state.value))
const heightPx = computed(() => dragPx.value ?? restingPx.value)

// The one place the height reaches the DOM; only while a drawer is mounted.
watch([heightPx, attached], ([h, on]) => {
  const root = document.documentElement.style
  if (on) root.setProperty('--drawer-height', `${h}px`)
  else root.removeProperty('--drawer-height')
}, { immediate: false })

export function attachDrawerSheet() {
  viewportH.value = window.innerHeight
  attached.value = true
}
export function detachDrawerSheet() { attached.value = false }
export function syncViewport() { viewportH.value = window.innerHeight }

export function useDrawerSheet() {
  function set(s: DrawerState) { state.value = s; dragPx.value = null }
  function dragTo(px: number) {
    dragPx.value = Math.min(restingFor('full'), Math.max(PEEK_PX, px))
  }
  function release() {
    const h = dragPx.value ?? restingPx.value
    let best: DrawerState = 'half'
    let bestD = Infinity
    for (const s of ORDER) {
      const d = Math.abs(restingFor(s) - h)
      if (d < bestD) { bestD = d; best = s }
    }
    set(best)
  }
  return { state, heightPx, restingPx, set, dragTo, release }
}
