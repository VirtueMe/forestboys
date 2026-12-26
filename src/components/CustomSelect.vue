<template>
  <div ref="rootRef" class="custom-select" :class="{ open: isOpen, disabled }">
    <div class="custom-select-trigger" @click="toggleOpen">
      <span class="trigger-label">
        <template v-if="multiple">
          <template v-if="!(modelValue as string[]).length">
            <span class="placeholder">{{ placeholder }}</span>
          </template>
          <template v-else-if="(modelValue as string[]).length === options.length">
            <span class="placeholder">{{ placeholder }}</span>
          </template>
          <template v-else-if="(modelValue as string[]).length === 1">
            <span class="color-dot" :style="{ background: colorMap[(modelValue as string[])[0]] ?? '#666' }"></span>
            <span>{{ (modelValue as string[])[0] }}</span>
          </template>
          <template v-else>
            <span class="label-mobile">
              <span
                v-for="val in (modelValue as string[])"
                :key="val"
                v-readable="scheme"
                class="type-pill"
                :style="{ background: colorMap[val] ?? '#666' }"
              >{{ val }}</span>
            </span>
            <span class="label-desktop">
              <template v-for="(val, i) in (modelValue as string[])" :key="val">
                <span class="color-dot" :style="{ background: colorMap[val] ?? '#666' }"></span>
                <span>{{ val }}</span>
                <span v-if="i < (modelValue as string[]).length - 1" class="sep">, </span>
              </template>
            </span>
          </template>
        </template>
        <template v-else>
          <span v-if="!(modelValue as string)" class="placeholder">{{ placeholder }}</span>
          <span v-else>{{ modelValue }}</span>
        </template>
      </span>
      <span class="chevron">▾</span>
    </div>

    <div v-if="isOpen" class="custom-select-options">
      <div v-if="!multiple" class="custom-option" @click="select('')">
        <span class="option-label placeholder">{{ placeholder }}</span>
      </div>
      <div
        v-for="opt in options"
        :key="opt"
        class="custom-option"
        :class="{ selected: isSelected(opt) }"
        :title="opt"
        @click="pick(opt)"
      >
        <span v-if="multiple" class="check">{{ isSelected(opt) ? '✓' : '' }}</span>
        <span class="color-dot" :style="{ background: colorMap[opt] ?? '#666' }"></span>
        <span class="option-label">{{ opt }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, type Directive } from 'vue'
import { textOn } from '@/utils/contrast.ts'

interface Props {
  options:     string[]
  modelValue:  string | string[]
  placeholder: string
  multiple?:   boolean
  disabled?:   boolean
  colorMap?:   Record<string, string>
}

const props = withDefaults(defineProps<Props>(), {
  multiple:  false,
  disabled:  false,
  colorMap:  () => ({}),
})

const emit = defineEmits<{ (e: 'update:modelValue', val: string | string[]): void }>()

const isOpen  = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function toggleOpen() {
  if (props.disabled) return
  isOpen.value = !isOpen.value
}

function isSelected(opt: string): boolean {
  if (props.multiple) return (props.modelValue as string[]).includes(opt)
  return props.modelValue === opt
}

function select(val: string) {
  emit('update:modelValue', val)
  isOpen.value = false
}

function pick(opt: string) {
  if (!props.multiple) { select(opt); return }
  const current = props.modelValue as string[]
  const next = current.includes(opt)
    ? current.filter(v => v !== opt)
    : [...current, opt]
  emit('update:modelValue', next)
  // stay open for multi-select
}

// A pill's colour may be a `var(--…)`, so its text is chosen from the fill the browser computed. `scheme` is
// bound only so that a change of theme, which changes those fills, runs the directive again.
const dark   = window.matchMedia('(prefers-color-scheme: dark)')
const scheme = ref(dark.matches)
function onSchemeChange() { scheme.value = dark.matches }
function chooseText(el: HTMLElement) { el.style.color = textOn(getComputedStyle(el).backgroundColor) }
const vReadable: Directive<HTMLElement, boolean> = { mounted: chooseText, updated: chooseText }

function onDocClick(e: MouseEvent) {
  if (!isOpen.value) return
  if (!rootRef.value?.contains(e.target as Node)) isOpen.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocClick, true)
  dark.addEventListener('change', onSchemeChange)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick, true)
  dark.removeEventListener('change', onSchemeChange)
})
</script>

<style scoped>
.custom-select {
  container-type: inline-size;
  position: relative;
  width: 100%;
  font-size: 13px;
  user-select: none;
}

.custom-select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--rule);
  border-radius: 6px;
  background: var(--paper);
  color: var(--ink);
  cursor: pointer;
  min-height: 30px;
  box-sizing: border-box;
}

.custom-select.disabled .custom-select-trigger {
  opacity: 0.45;
  cursor: default;
}

.custom-select.open .custom-select-trigger {
  border-color: var(--focus);
}

.trigger-label {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  flex-shrink: 0;
  color: var(--muted);
  font-size: 11px;
}

.custom-select-options {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0,0,0,0.12);
  z-index: 200;
  max-height: 280px;
  overflow-y: auto;
}

.custom-option {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  cursor: pointer;
  border-bottom: 1px solid var(--rule);
}

.custom-option:last-child { border-bottom: none; }

.custom-option:hover { background: var(--paper); }

.custom-option.selected { background: color-mix(in srgb, var(--focus) 6%, transparent); }

.check {
  width: 14px;
  flex-shrink: 0;
  font-size: 11px;
  color: var(--focus);
  font-weight: 700;
}

.color-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.placeholder {
  color: var(--muted);
}

.label-mobile  { display: none; }
.label-desktop { display: inline; }
.sep { color: var(--muted); }
.label-desktop .color-dot { margin-right: 4px; }

.type-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
}

@container (max-width: 260px) {
  .label-mobile  { display: flex; gap: 4px; align-items: center; }
  .label-desktop { display: none; }
}
</style>
