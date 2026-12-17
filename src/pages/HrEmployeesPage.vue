<script setup>
// The HR employee finder: one question, one list. Every row is a link to that
// person's own page at /hr/employees/:id — there is no panel beside the list and
// no sheet, so the component that reads an employee is always a full page.
//
// The search text survives the round trip through the route (?q=): the row link
// carries it to the detail page, and the detail page's back control carries it
// home. Nothing is written to localStorage.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import HrEmployeeExportDialog from '../components/HrEmployeeExportDialog.vue'

const MIN_LENGTH = 2
const SEARCH_ERROR = 'ไม่สามารถค้นหาได้ กรุณาลองใหม่'
const TOO_SHORT = 'พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา'
const EMPTY = 'ไม่พบพนักงานที่ตรงกับคำค้น'
const LIMIT_NOTE = 'สูงสุด 50 รายการ'

const route = useRoute()

const query = ref('')
const results = ref([])
const loading = ref(false)
const errorMessage = ref('')
const hint = ref('')
const searched = ref(false)

const searchInput = ref(null)

// The export picker: its own component, so this page keeps one search request.
const exportOpen = ref(false)
const exportNote = ref('')

let timer = null
// The first fill from ?q= runs its search immediately; the debounce watcher
// would only repeat the same request 300ms later.
let fromRouteQuery = false

async function search() {
  const text = query.value.replace(/\s+/g, ' ').trim()
  errorMessage.value = ''

  if (text.length < MIN_LENGTH) {
    results.value = []
    searched.value = false
    hint.value = text.length === 0 ? '' : TOO_SHORT
    return
  }

  hint.value = ''
  loading.value = true
  try {
    const response = await fetch(`/api/hr/employees?q=${encodeURIComponent(text)}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      results.value = []
      searched.value = false
      errorMessage.value = typeof data.message === 'string' ? data.message : SEARCH_ERROR
      return
    }
    results.value = Array.isArray(data.results) ? data.results : []
    searched.value = true
  } catch {
    results.value = []
    searched.value = false
    errorMessage.value = SEARCH_ERROR
  } finally {
    loading.value = false
  }
}

watch(query, () => {
  if (fromRouteQuery) {
    fromRouteQuery = false
    return
  }
  if (timer) clearTimeout(timer)
  timer = setTimeout(search, 300)
})

function openExport() {
  exportNote.value = ''
  exportOpen.value = true
}

/** What the dialog reports after a file is saved; the dialog owns its errors. */
function onExported({ count, truncated }) {
  if (count === null) {
    exportNote.value = 'ส่งออกไฟล์แล้ว'
    return
  }
  exportNote.value = truncated
    ? `ส่งออก ${count} รายการแรกแล้ว แต่ยังไม่ครบ กรุณาใช้คำค้นให้แคบลงแล้วส่งออกอีกครั้ง`
    : `ส่งออก ${count} รายการแล้ว`
}

/** The row is the link, and it carries the search that found it. */
function rowTarget(item) {
  const text = query.value.replace(/\s+/g, ' ').trim()
  return {
    path: `/hr/employees/${encodeURIComponent(item.id)}`,
    query: text.length > 0 ? { q: text } : {},
  }
}

// full_name of older rows already starts with the prefix; do not repeat it.
function displayName(item) {
  const name = item.fullName || '—'
  const prefix = item.namePrefix
  if (!prefix || name.startsWith(prefix)) return name
  return `${prefix} ${name}`
}

onMounted(() => {
  const initial = typeof route?.query?.q === 'string' ? route.query.q : ''
  if (initial.replace(/\s+/g, ' ').trim().length < MIN_LENGTH) return
  fromRouteQuery = true
  query.value = initial
  search()
})

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <main class="page">
    <!-- The finder: the page's one question, and the way in from a spreadsheet. -->
    <section class="finder" aria-labelledby="employees-title">
      <div class="finder-copy">
        <p class="eyebrow">ฝ่ายบุคคล</p>
        <h1 id="employees-title" class="title">รายชื่อพนักงาน</h1>
        <p class="sub">
          ค้นด้วยชื่อหรือรหัสพนักงาน อย่างน้อย 2 ตัวอักษร · แสดงสูงสุด 50 รายการ ·
          ไม่แสดงเลขบัตรประชาชนในหน้านี้
        </p>
      </div>

      <label class="search">
        <span class="search-icon" aria-hidden="true">
          <span class="material-symbols-outlined">search</span>
        </span>
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          placeholder="พิมพ์ชื่อ หรือรหัสพนักงาน"
          autocomplete="off"
          aria-label="ค้นหาพนักงาน"
        />
      </label>

      <p v-if="hint" class="search-hint">{{ hint }}</p>

      <div class="finder-actions">
        <button type="button" class="export-link" @click="openExport">
          ส่งออก Excel
        </button>

        <RouterLink to="/hr/employees/import" class="import-link">
          <span>นำเข้าข้อมูลพนักงาน</span>
          <span class="import-arrow" aria-hidden="true">→</span>
        </RouterLink>
      </div>

      <p v-if="exportNote" class="export-note" role="status">{{ exportNote }}</p>
    </section>

    <!-- The results: one row per person, the whole row a link to that person. -->
    <section class="results" aria-labelledby="results-title">
      <div class="panel-head">
        <h2 id="results-title" class="panel-title">ผลการค้นหา</h2>
        <span class="panel-meta">{{ searched ? `${results.length} รายการ` : LIMIT_NOTE }}</span>
      </div>

      <div v-if="loading" class="skeleton-list">
        <p class="skeleton-status" role="status" aria-live="polite">กำลังค้นหา…</p>
        <div class="skeleton-rows" aria-hidden="true">
          <div v-for="n in 4" :key="n" class="skeleton-row">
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

      <v-alert v-if="errorMessage" type="error" variant="tonal" class="mb-4">
        {{ errorMessage }}
      </v-alert>

      <div v-else-if="results.length" class="table">
        <div class="list-head" aria-hidden="true">
          <span>รหัสพนักงาน</span>
          <span>ชื่อ-สกุล</span>
          <span>แผนก</span>
          <span>สถานะ</span>
        </div>

        <RouterLink
          v-for="(item, index) in results"
          :key="item.id"
          :to="rowTarget(item)"
          class="list-row"
          :style="{ '--stagger': index }"
        >
          <span class="cell code" data-label="รหัส">{{ item.employeeCode || '—' }}</span>
          <span class="cell name" data-label="ชื่อ-สกุล">{{ displayName(item) }}</span>
          <span class="cell dept" data-label="แผนก">{{ item.departmentName || '—' }}</span>
          <span class="cell status" data-label="สถานะ">
            <span class="badge" :class="item.isActive ? 'badge-on' : 'badge-off'">
              {{ item.isActive ? 'ใช้งานอยู่' : 'ปิดการใช้งาน' }}
            </span>
          </span>
        </RouterLink>
      </div>

      <p v-else-if="searched && !loading" class="empty-line">{{ EMPTY }}</p>
    </section>

    <HrEmployeeExportDialog
      :open="exportOpen"
      :query="query"
      @close="exportOpen = false"
      @exported="onExported"
    />
  </main>
</template>

<!-- Glass tiers. Unscoped so the tint and blur can live on :root next to the tier
     flag AppBackground3D.vue publishes (data-bg-tier). Tint 0.88: low enough that
     the field reads through the glass, high enough that slate-600 keeps 4.5:1 over
     the darkest scene pixel (measured in tests/hr-employees-ux.test.js). Blur
     follows the tier: 18px at high, 8px at medium and low, none at static. -->
<style>
:root {
  --dir-glass: rgba(255, 255, 255, 0.88);
  --dir-blur: 18px;
  --dir-filter: blur(var(--dir-blur)) saturate(1.1);
  --dir-edge: rgba(255, 255, 255, 0.66);
  --dir-shadow: 0 16px 38px rgba(23, 32, 84, 0.13);
}

:root[data-bg-tier='medium'],
:root[data-bg-tier='low'] {
  --dir-blur: 8px;
}

/* No scene to frost on the static tier: the same contrast floor, a slightly
   stronger tint and no backdrop filter at all. */
:root[data-bg-tier='static'] {
  --dir-blur: 0px;
  --dir-filter: none;
  --dir-glass: rgba(255, 255, 255, 0.9);
}
</style>

<style scoped>
.page {
  /* The page palette, declared once. Contrast (WCAG AA, normal text) is asserted
     in tests/hr-employees-ux.test.js, against the frosted backdrop over the
     darkest scene pixel and against every opaque fill:
       indigo-900 on glass 13.4, slate-700 8.4, slate-600 6.2
       indigo-700 on glass 6.4, white on indigo-600 6.29
       status pairs on their own fills: 5.74 / 5.65 */
  --ink: #1e1b4b;
  --ink-body: #334155;
  --ink-muted: #475569;
  --accent: #4f46e5;
  --accent-deep: #4338ca;
  --focus: #8b5cf6;
  --line: rgba(30, 27, 75, 0.12);
  --field-line: rgba(30, 27, 75, 0.52);
  --tap: 44px;
  --radius-panel: 22px;

  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 0 64px;
  color: var(--ink);
  /* No page background: the field is the backdrop and every block of text sits
     on one of the two frosted panels below. */
  background: transparent;
}

/* Wide screens move the finder into a 300px rail beside the results, so the
   list keeps the width it needs. Same 1080px switch as the HR leave console. */
@media (min-width: 1080px) {
  .page {
    grid-template-columns: 300px minmax(0, 1fr);
    align-items: start;
    column-gap: 24px;
    padding-top: 32px;
  }
}

.finder,
.results {
  position: relative;
  background-color: var(--dir-glass);
  background-image: linear-gradient(150deg, rgba(255, 255, 255, 0.2) 0%, rgba(255, 255, 255, 0) 60%);
  border: 1px solid var(--dir-edge);
  border-radius: var(--radius-panel);
  box-shadow: var(--dir-shadow);
  -webkit-backdrop-filter: var(--dir-filter);
  backdrop-filter: var(--dir-filter);
}

.finder {
  display: grid;
  gap: 16px;
  overflow: hidden;
  padding: 24px;
}

/* Decoration only: a soft violet glow in the empty corner of the finder. */
.finder::after {
  content: '';
  position: absolute;
  right: -80px;
  top: -90px;
  width: 220px;
  height: 220px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(139, 92, 246, 0.2) 0%,
    rgba(79, 70, 229, 0.09) 45%,
    rgba(255, 255, 255, 0) 70%
  );
  pointer-events: none;
}

.finder-copy {
  min-width: 0;
}

.eyebrow {
  margin: 0 0 8px;
  font-family: 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.08em;
  color: var(--ink-muted);
}

.title {
  margin: 0 0 8px;
  font-family: 'Prompt', sans-serif;
  font-size: 30px;
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.sub {
  margin: 0;
  max-width: 56ch;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

/* The field is the page's main control: 44px tall, a boundary that shows on
   glass, and a violet ring when it takes focus. */
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 12px;
  border: 1px solid var(--field-line);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.75);
  color: var(--ink-muted);
}

.search:focus-within {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.search-icon {
  display: inline-flex;
  flex: 0 0 auto;
  color: var(--ink-muted);
}

.search input {
  flex: 1;
  min-width: 0;
  min-height: var(--tap);
  border: none;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 16px;
  color: var(--ink);
}

.search input::placeholder {
  color: var(--ink-muted);
  opacity: 1;
}

.search-hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
}

/* The rail is 300px on desktop, so the two controls stack: side by side they
   would truncate "นำเข้าข้อมูลพนักงาน". */
.finder-actions {
  display: grid;
  gap: 8px;
}

/* The export opener is the region's primary control: a bordered 44px button in
   indigo-700 (6.4:1 on the glass), with the same 3.43:1 boundary as the field. */
.export-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: var(--tap);
  padding: 0 14px;
  border: 1px solid var(--field-line);
  border-radius: 12px;
  background: rgba(79, 70, 229, 0.08);
  color: var(--accent-deep);
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--motion-release) ease,
    border-color var(--motion-release) ease;
}

.export-link:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.export-note {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.import-link {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--tap);
  padding: 0 14px;
  /* A bordered control, so its outline is a real boundary: --line (0.12) read
     1.27:1 against the glass; --field-line paints at 3.43:1, like the search field. */
  border: 1px solid var(--field-line);
  border-radius: 12px;
  color: var(--accent-deep);
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  transition:
    background-color var(--motion-release) ease,
    border-color var(--motion-release) ease;
}

.import-arrow {
  display: inline-block;
  transition: transform var(--motion-release) ease;
}

.results {
  padding: 20px 8px 8px;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 0 14px 12px;
}

.panel-title {
  margin: 0;
  font-family: 'Prompt', sans-serif;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

.panel-meta {
  font-family: 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.table {
  display: grid;
}

.list-head,
.list-row {
  display: grid;
  grid-template-columns: 150px minmax(0, 1.6fr) minmax(0, 1fr) 130px;
  gap: 12px;
  align-items: center;
  text-align: left;
}

.list-head {
  padding: 6px 8px 10px;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink-muted);
}

/* The whole row is the link, so the tap target is the row, not a cell. */
.list-row {
  width: 100%;
  min-height: var(--tap);
  padding: 12px 8px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  font-size: 15px;
  line-height: 1.5;
  text-decoration: none;
  transition: background-color var(--motion-release) ease;
}

.list-row:last-child {
  border-bottom: none;
}

.list-row:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.cell {
  min-width: 0;
  overflow-wrap: anywhere;
}

.code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  letter-spacing: 0.03em;
  color: var(--ink-muted);
}

.name {
  font-weight: 600;
}

.dept {
  color: var(--ink-body);
}

.badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.5;
  white-space: nowrap;
}

.badge-on {
  background: #e6f4ec;
  color: #1c6b3f;
}

.badge-off {
  background: #f1f1f1;
  /* 5.65:1 on the fill; #6a6a6a was 4.79:1. */
  color: #5f5f5f;
}

.empty-line {
  margin: 0;
  padding: 10px 14px 16px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

/* Hover and press are for a real mouse only: a finger gets no hover state. */
@media (hover: hover) and (pointer: fine) {
  .list-row:hover {
    background-color: rgba(79, 70, 229, 0.055);
  }

  .list-row:active {
    transform: scale(0.995);
  }

  .import-link:hover {
    background-color: rgba(79, 70, 229, 0.07);
    border-color: rgba(79, 70, 229, 0.35);
  }

  .export-link:hover {
    background-color: rgba(79, 70, 229, 0.14);
    border-color: rgba(79, 70, 229, 0.35);
  }

  .export-link:active {
    transform: scale(0.99);
  }

  .import-link:hover .import-arrow {
    transform: translateX(3px);
  }

  .import-link:active {
    transform: scale(0.99);
  }
}

/* Phones: the table becomes cards, one per person, with the column name in
   front of each value. Every row is still a single 44px+ target. */
@media (max-width: 640px) {
  .page {
    gap: 16px;
    padding: 20px 0 56px;
  }

  .finder {
    gap: 14px;
    padding: 18px;
    border-radius: 18px;
  }

  .title {
    font-size: 28px;
  }

  .results {
    padding: 16px 6px 6px;
    border-radius: 18px;
  }

  .list-head {
    display: none;
  }

  .list-row {
    grid-template-columns: 1fr;
    gap: 6px;
    min-height: var(--tap);
    margin-bottom: 10px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 14px;
  }

  .list-row:last-child {
    margin-bottom: 0;
  }

  .cell {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    gap: 8px;
  }

  .cell::before {
    content: attr(data-label);
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-muted);
  }

  /* The pill keeps its own width instead of filling the value column. */
  .list-row .badge {
    justify-self: start;
  }
}

/* The entrance: a short rise and fade, 50ms apart. It lives entirely inside
   no-preference, so a reduced-motion visitor gets the finished page with no
   animation at all. Transform and opacity only, and the content is already in
   the DOM at its final state (backwards fill). */
@media (prefers-reduced-motion: no-preference) {
  @keyframes dir-rise {
    from {
      opacity: 0;
      transform: translate3d(0, 12px, 0);
    }
  }

  .finder {
    animation: dir-rise var(--motion-entrance) var(--motion-ease) backwards;
  }

  .results {
    animation: dir-rise 0.42s var(--motion-ease) 80ms backwards;
  }

  .list-row {
    animation: dir-rise 0.42s var(--motion-ease) backwards;
    animation-delay: calc((var(--stagger, 0) + 3) * var(--motion-stagger));
  }
}

@media (prefers-reduced-motion: reduce) {
  .finder,
  .results,
  .list-row,
  .import-link,
  .import-arrow,
  .export-link {
    animation: none;
    transition: none;
  }
}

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
  display: block;
  height: 12px;
  border-radius: 999px;
  background: rgba(30, 27, 75, 0.12);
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
</style>
