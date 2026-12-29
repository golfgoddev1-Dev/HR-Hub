import { nextTick } from 'vue'

// Bring a message or result into view only when it sits off screen, so a phone
// user sees what their tap did. Reduced motion jumps instead of gliding.
export async function showNow(element) {
  await nextTick()
  const target = element?.value ?? element
  if (!target || typeof target.scrollIntoView !== 'function') return
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
}
