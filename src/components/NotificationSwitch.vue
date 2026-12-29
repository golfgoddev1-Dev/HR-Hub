<script setup>
defineProps({
  checked: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  label: { type: String, required: true },
})
defineEmits(['toggle'])
</script>

<template>
  <div class="notify-control">
    <span class="notify-state">{{ checked ? 'เปิดอยู่' : 'ปิดอยู่' }}</span>
    <button
      type="button"
      role="switch"
      class="notify-switch"
      :class="{ 'notify-switch-on': checked }"
      :aria-checked="checked"
      :aria-label="label"
      :disabled="disabled || busy"
      @click="$emit('toggle')"
    >
      <span class="notify-thumb" aria-hidden="true"></span>
    </button>
  </div>
</template>

<style scoped>
.notify-control {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}

.notify-state {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-muted);
  white-space: nowrap;
}

.notify-switch {
  position: relative;
  width: 46px;
  height: 26px;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: #ddd5d2;
  cursor: pointer;
}

/* The pill keeps its 46x26 paint; this transparent layer is the 44px tap area,
   so the switch grows for a finger without changing how it looks. */
.notify-switch::before {
  content: '';
  position: absolute;
  inset: -10px -1px;
}

.notify-switch-on {
  border-color: var(--ink);
  background: var(--ink);
}

.notify-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--paper-raised);
  box-shadow: 0 1px 3px rgba(33, 33, 33, 0.35);
}

.notify-switch-on .notify-thumb {
  transform: translateX(20px);
}

.notify-switch:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
}

.notify-switch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: no-preference) {
  .notify-switch {
    transition: background-color var(--motion-release) ease, border-color var(--motion-release) ease;
  }

  .notify-thumb {
    transition: transform var(--motion-release) var(--motion-ease);
  }
}

@media (max-width: 360px) {
  .notify-control {
    gap: 6px;
  }
}
</style>
