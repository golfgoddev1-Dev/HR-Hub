<!-- Shared static list skeleton. It stays small, owns no styles, and renders the
     same rows, bars and status text that the pages used to repeat inline. -->
<template>
  <div class="skeleton-list">
    <p class="skeleton-status" role="status" aria-live="polite">{{ label }}</p>
    <div v-for="n in rows" :key="n" class="skeleton-row" aria-hidden="true">
      <span v-for="bar in 3" :key="bar" class="skeleton-bar"></span>
    </div>
  </div>
</template>

<script setup>
defineProps({
  rows: { type: Number, default: 4 },
  label: { type: String, default: 'กำลังโหลด…' },
})
</script>
