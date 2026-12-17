<template>
  <!-- What RouterView shows while a page chunk downloads. It is content only and
       sits in the same box as a page, so the nav above it never moves. A header
       panel and a list panel reserve the space the real page will take, which
       keeps the first paint from shifting when the chunk arrives. Kept light
       (no blur, no shadow, no animation) so it does not compete with the page
       chunk for paint time before LCP. -->
  <main class="content page-loading" role="status" aria-live="polite" aria-label="กำลังโหลดหน้า">
    <div class="page-loading__head" aria-hidden="true">
      <span class="skeleton-bar page-loading__eyebrow"></span>
      <span class="skeleton-bar page-loading__title"></span>
      <span class="skeleton-bar page-loading__sub"></span>
    </div>
    <section class="page-loading__panel" aria-hidden="true">
      <div v-for="n in 4" :key="n" class="page-loading__row">
        <span class="skeleton-bar page-loading__code"></span>
        <span class="skeleton-bar page-loading__line"></span>
        <span class="skeleton-bar page-loading__line page-loading__line--short"></span>
      </div>
    </section>
  </main>
</template>

<style scoped>
.content {
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 20px 64px;
}

.page-loading {
  display: grid;
  gap: 20px;
}

.page-loading__head,
.page-loading__panel {
  background-color: var(--glass-tint-strong);
  border: 1px solid var(--glass-border);
  border-radius: 20px;
}

.page-loading__head {
  display: grid;
  gap: 10px;
  padding: 26px 28px;
}

.page-loading__panel {
  display: grid;
  gap: 0;
  padding: 8px;
}

.page-loading__row {
  display: grid;
  gap: 10px;
  padding: 16px 14px;
}

.page-loading__row + .page-loading__row {
  border-top: 1px solid var(--line, rgba(30, 27, 75, 0.12));
}

.skeleton-bar {
  display: block;
  height: 12px;
  border-radius: 999px;
  background: rgba(30, 27, 75, 0.12);
}

.page-loading__eyebrow {
  width: 72px;
  height: 12px;
}

.page-loading__title {
  width: min(38%, 280px);
  height: 30px;
}

.page-loading__sub {
  width: min(66%, 460px);
  height: 16px;
}

.page-loading__code {
  width: 108px;
  height: 14px;
}

.page-loading__line {
  width: 62%;
  height: 16px;
}

.page-loading__line--short {
  width: 38%;
}

@media (max-width: 599px) {
  .content {
    padding: 20px 14px 56px;
  }

  .page-loading__head {
    padding: 18px;
  }
}
</style>
