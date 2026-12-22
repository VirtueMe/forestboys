import { KIND_LABELS } from './duplicate.ts'

/** The label a kind of the rename endpoints stands for, or null. An event is two labels and renames through its own. */
export function renameLabel(kind: string): string | null {
  const labels = Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : []
  return labels.length === 1 ? labels[0] : null
}
