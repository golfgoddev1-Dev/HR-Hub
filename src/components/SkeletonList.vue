<template>
  <!-- Loading placeholder for a list. The bars are decorative (aria-hidden); the
       status line is for screen readers. Bars never animate layout properties:
       only a transform sweep on the highlight, off under reduced motion. -->
  <div class="skeleton-list">
    <p class="skeleton-status" role="status" aria-live="polite">{{ label }}</p>
    <div class="skeleton-rows" aria-hidden="true">
      <div v-for="n in rows" :key="n" class="skeleton-row">
        <div class="skeleton-row-head">
          <span class="skeleton-bar skeleton-code"></span>
          <span class="skeleton-bar skeleton-badge"></span>
        </div>
        <span class="skeleton-bar skeleton-title"></span>
        <div class="skeleton-facts">
          <span v-for="f in 4" :key="f" class="skeleton-fact">
            <span class="skeleton-bar skeleton-label"></span>
            <span class="skeleton-bar skeleton-value"></span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineProps({
  rows: { type: Number, default: 4 },
  label: { type: String, default: 'กำลังโหลด…' },
})
</script>

<style scoped>
.skeleton-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.skeleton-list {
  display: grid;
  gap: 0;
  width: 100%;
}

.skeleton-row {
  display: grid;
  gap: 10px;
  padding: 16px 14px;
  border-radius: 14px;
}

.skeleton-row + .skeleton-row {
  border-top: 1px solid var(--line, rgba(30, 27, 75, 0.12));
}

.skeleton-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.skeleton-bar {
  position: relative;
  display: block;
  overflow: hidden;
  height: 12px;
  border-radius: 999px;
  background: rgba(30, 27, 75, 0.12);
}

.skeleton-bar::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
  transform: translateX(-100%);
}

.skeleton-code {
  width: 108px;
  height: 14px;
}

.skeleton-badge {
  width: 64px;
  height: 24px;
}

.skeleton-title {
  width: min(56%, 260px);
  height: 20px;
}

.skeleton-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line, rgba(30, 27, 75, 0.12));
}

.skeleton-fact {
  display: grid;
  gap: 6px;
}

.skeleton-label {
  width: 46%;
  height: 10px;
}

.skeleton-value {
  width: 72%;
  height: 15px;
}

@media (min-width: 720px) {
  .skeleton-facts {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: no-preference) {
  @keyframes shimmerSweep {
    to {
      transform: translateX(100%);
    }
  }

  .skeleton-bar::after {
    animation: shimmerSweep 1.2s ease-in-out infinite;
  }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-bar::after {
    animation: none;
    transform: none;
  }
}
</style>
