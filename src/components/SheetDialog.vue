<script setup>
// The one read-only modal: a bottom sheet on phones, a centred dialog above.
// It owns what every modal needs: focus goes in, Tab stays in, Escape and the
// backdrop close it, and focus returns to whatever opened it.
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
})
const emit = defineEmits(['close'])

const titleId = useId()
const panel = ref(null)
const closeButton = ref(null)
let opener = null

/** The page behind must not scroll; the gutter is stable, so nothing shifts. */
function lockScroll(on) {
  document.documentElement.style.overflow = on ? 'hidden' : ''
}
onBeforeUnmount(() => props.open && lockScroll(false))

watch(
  () => props.open,
  async (open) => {
    lockScroll(open)
    if (open) opener = document.activeElement
    await nextTick()
    if (open) {
      closeButton.value?.focus()
      return
    }
    if (opener?.isConnected) opener.focus()
    opener = null
  }
)

function onKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return

  const nodes = [
    ...(panel.value?.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
    ) ?? []),
  ]
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const active = document.activeElement
  if (event.shiftKey && (active === first || active === panel.value)) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first?.focus()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="sheet-layer" @keydown="onKeydown">
        <div
          class="sheet-backdrop"
          aria-hidden="true"
          @click="emit('close')"
        ></div>
        <section
          ref="panel"
          class="sheet-panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
        >
          <header class="sheet-head">
            <div>
              <h2 :id="titleId" class="sheet-title">{{ title }}</h2>
              <slot name="meta" />
            </div>
            <button ref="closeButton" type="button" class="sheet-close" @click="emit('close')">
              ปิด
            </button>
          </header>
          <div class="sheet-body">
            <slot />
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  font-family: 'Sarabun', sans-serif;
  color: var(--ink);
}

.sheet-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(33, 33, 33, 0.45);
}

.sheet-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: 80vh;
  overflow: hidden;
  border-radius: 20px;
  background: var(--paper);
  box-shadow: var(--paper-shadow);
}

.sheet-panel:focus {
  outline: none;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px;
  border-bottom: 1px solid var(--line);
}

.sheet-title {
  margin: 0;
  font: 600 20px/1.4 var(--font-title);
  overflow-wrap: anywhere;
}

.sheet-close {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font: 600 14px/1.3 'Prompt', sans-serif;
  cursor: pointer;
}

.sheet-body {
  padding: 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

@media (max-width: 767px) {
  .sheet-layer {
    align-items: flex-end;
    padding: 0;
  }

  .sheet-panel {
    width: 100%;
    border-radius: 20px 20px 0 0;
  }

  .sheet-body {
    padding-bottom: calc(16px + env(safe-area-inset-bottom));
  }
}

@media (hover: hover) and (pointer: fine) {
  .sheet-close:hover {
    background: var(--ink);
    color: var(--on-ink);
  }
}

/* The backdrop fades while the panel rises; leaving is quicker than entering. */
@media (prefers-reduced-motion: no-preference) {
  .sheet-close {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }

  .sheet-enter-active,
  .sheet-enter-active .sheet-panel {
    transition: opacity var(--motion-hover) var(--motion-ease), transform var(--motion-hover) var(--motion-ease);
  }

  .sheet-leave-active,
  .sheet-leave-active .sheet-panel {
    transition: opacity var(--motion-release) ease, transform var(--motion-release) ease;
  }

  .sheet-enter-from,
  .sheet-leave-to {
    opacity: 0;
  }

  .sheet-enter-from .sheet-panel,
  .sheet-leave-to .sheet-panel {
    transform: translate3d(0, 24px, 0);
  }
}
</style>
