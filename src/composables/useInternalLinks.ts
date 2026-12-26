import { onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'

/**
 * Sends a plain click on a description's internal link (`a.internal-link`, from `blocksToHtml`) to
 * the router, so the app is not loaded again. A modified or non-primary click is left to the browser,
 * which opens a tab or window as usual.
 */
export function followInternalLink(e: MouseEvent, push: (to: string) => unknown): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const href = (e.target as Element | null)?.closest?.('a.internal-link')?.getAttribute('href')
  if (!href) return
  e.preventDefault()
  void push(href)
}

/** Installed once, by the app shell. Capture phase: popups stop clicks from bubbling. */
export function useInternalLinks(): void {
  const router = useRouter()
  const onClick = (e: MouseEvent): void => followInternalLink(e, to => router.push(to))
  onMounted(() => document.addEventListener('click', onClick, true))
  onBeforeUnmount(() => document.removeEventListener('click', onClick, true))
}
