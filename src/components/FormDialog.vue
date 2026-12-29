<script setup>
// The confirm/form dialog of the meeting pages. It owns the shared motion and the
// focus contract; the page owns the text, the fields and the buttons.
// `[data-autofocus]` picks the control that takes focus on open.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { focusPanel, restoreFocus, trapTabKey } from '../lib/dialog-focus.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  titleId: { type: String, required: true },
  title: { type: String, required: true },
  // A request is running: Escape and the backdrop must not drop it.
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

const panel = ref(null)
let opener = null

function lockScroll(on) {
  document.documentElement.style.overflow = on ? 'hidden' : ''
}
onBeforeUnmount(() => props.open && lockScroll(false))

watch(
  () => props.open,
  async (open) => {
    lockScroll(open)
    if (open) {
      opener = document.activeElement
      await nextTick()
      focusPanel(panel.value, panel.value?.querySelector('[data-autofocus]'))
      return
    }
    await nextTick()
    restoreFocus(opener)
    opener = null
  }
)

// The pressed button is disabled while busy, and the browser then drops its focus.
watch(
  () => props.busy,
  async () => {
    await nextTick()
    const active = document.activeElement
    if (props.open && (active?.disabled || !panel.value?.contains(active))) panel.value?.focus()
  }
)

function close() {
  if (!props.busy) emit('close')
}

function onKeydown(event) {
  if (event.key === 'Escape') close()
  else trapTabKey(event, panel.value)
}
</script>

<template>
  <!-- Teleported so the backdrop covers the phone dock too. -->
  <Teleport to="body">
    <Transition name="layer">
      <div v-if="open" class="dialog-layer" @click.self="close">
        <div
          ref="panel"
          class="dialog-panel"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          @keydown="onKeydown"
        >
          <h2 :id="titleId" class="dialog-title">{{ title }}</h2>
          <slot />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog-layer {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  padding: 16px;
  background: rgba(33, 33, 33, 0.45);
  color: var(--ink);
  font-family: 'Sarabun', sans-serif;
}

.dialog-panel {
  width: min(460px, 100%);
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  margin: auto;
  padding: 24px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: 20px;
  background: var(--paper);
  box-shadow: var(--paper-shadow);
}

.dialog-panel:focus {
  outline: none;
}

.dialog-title {
  margin: 0 0 8px;
  font: 600 22px/1.4 var(--font-title);
  overflow-wrap: anywhere;
}

.dialog-panel :slotted(.dialog-text) {
  margin: 0 0 16px;
  color: var(--ink-body);
  font-size: 15px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.dialog-panel :slotted(.dialog-actions) {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 20px;
}

@media (max-width: 480px) {
  .dialog-panel :slotted(.dialog-actions) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
