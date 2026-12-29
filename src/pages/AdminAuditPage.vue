<script setup>
// System-admin only: the audit log as a ledger, newest first, grouped by Bangkok
// day. Read-only. Filters apply on change; "โหลดเพิ่ม" asks for the next page with
// the cursor the server returned. Rules and labels live in src/lib/admin-audit.js.
import { computed, nextTick, onMounted, ref } from 'vue'
import {
  AUDIT_ACTION_OPTIONS,
  AUDIT_LOAD_ERROR,
  auditHeadline,
  buildAuditUrl,
  groupByDay,
  isRangeReversed,
  personLabel,
  readAuditPage,
} from '../lib/admin-audit.js'
import { formatBangkokDate, formatBangkokTime } from '../time.js'

const action = ref('')
const from = ref('')
const to = ref('')

const items = ref([])
const nextBefore = ref(null)
const loading = ref(false)
const loadingMore = ref(false)
const errorMessage = ref('')
const loaded = ref(false)

let ticket = 0

const groups = computed(() => groupByDay(items.value))
const retryButton = ref(null)
const rangeReversed = computed(() => isRangeReversed(from.value, to.value))
const hasFilter = computed(() => Boolean(action.value || from.value || to.value))

async function fetchPage(before) {
  const response = await fetch(
    buildAuditUrl({ action: action.value, from: from.value, to: to.value, before }),
    { credentials: 'same-origin' }
  )
  const data = await response.json().catch(() => null)
  const page = response.ok ? readAuditPage(data) : null
  if (!page) {
    const error = new Error('audit read failed')
    error.userMessage = typeof data?.message === 'string' ? data.message : AUDIT_LOAD_ERROR
    throw error
  }
  return page
}

// The retry button is replaced while it loads; focus goes back to it, or to the filters.
async function retry() {
  await reload()
  await nextTick()
  ;(retryButton.value ?? document.getElementById('audit-action'))?.focus()
}

async function reload() {
  if (rangeReversed.value) return
  const mine = ++ticket
  loading.value = true
  errorMessage.value = ''
  try {
    const page = await fetchPage('')
    if (mine !== ticket) return
    items.value = page.items
    nextBefore.value = page.nextBefore
    loaded.value = true
  } catch (error) {
    if (mine !== ticket) return
    items.value = []
    nextBefore.value = null
    errorMessage.value = error.userMessage ?? AUDIT_LOAD_ERROR
  } finally {
    if (mine === ticket) loading.value = false
  }
}

async function loadMore() {
  if (!nextBefore.value || loadingMore.value || rangeReversed.value) return
  const mine = ticket
  loadingMore.value = true
  errorMessage.value = ''
  try {
    const page = await fetchPage(nextBefore.value)
    if (mine !== ticket) return
    items.value = [...items.value, ...page.items]
    nextBefore.value = page.nextBefore
  } catch (error) {
    if (mine !== ticket) return
    errorMessage.value = error.userMessage ?? AUDIT_LOAD_ERROR
  } finally {
    loadingMore.value = false
  }
}

function clearFilters() {
  action.value = ''
  from.value = ''
  to.value = ''
  reload()
}

onMounted(reload)
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">ประวัติการใช้งานระบบ</h1>
      <p class="sub">
        ใครทำอะไร เมื่อไหร่ เรียงจากล่าสุด ไม่แสดงรายละเอียดส่วนบุคคล เช่น เลขบัตรประชาชนหรือ PIN
      </p>
    </header>

    <section class="card filters" aria-label="ตัวกรอง">
      <div class="field field-action">
        <label class="form-label" for="audit-action">การกระทำ</label>
        <select id="audit-action" v-model="action" class="form-control" @change="reload">
          <option value="">ทุกการกระทำ</option>
          <option v-for="option in AUDIT_ACTION_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>
      <div class="field">
        <label class="form-label" for="audit-from">ตั้งแต่วันที่</label>
        <input id="audit-from" v-model="from" class="form-control" type="date" @change="reload" />
      </div>
      <div class="field">
        <label class="form-label" for="audit-to">ถึงวันที่</label>
        <input id="audit-to" v-model="to" class="form-control" type="date" @change="reload" />
      </div>
      <button
        v-if="hasFilter"
        type="button"
        class="form-btn clear"
        @click="clearFilters"
      >
        ล้างตัวกรอง
      </button>
      <p v-if="rangeReversed" class="form-error range-error" role="alert">
        วันที่เริ่มอยู่หลังวันที่สิ้นสุด กรุณาเลือกช่วงวันที่ใหม่
      </p>
    </section>

    <div v-if="loading" class="card"><SkeletonList label="กำลังโหลดประวัติ…" /></div>
    <div v-else-if="errorMessage && items.length === 0" class="card failed">
      <p class="form-error" role="alert">{{ errorMessage }}</p>
      <button ref="retryButton" type="button" class="form-btn" @click="retry">ลองใหม่</button>
    </div>
    <p v-else-if="loaded && items.length === 0" class="card text">
      {{
        hasFilter
          ? 'ไม่มีรายการที่ตรงกับตัวกรอง ลองเลือกการกระทำอื่นหรือขยายช่วงวันที่'
          : 'ยังไม่มีประวัติการใช้งาน รายการจะขึ้นที่นี่เมื่อมีคนใช้งานระบบ'
      }}
    </p>

    <section
      v-for="group in loading ? [] : groups"
      :key="group.key"
      class="card day"
      :aria-labelledby="`day-${group.key}`"
    >
      <h2 :id="`day-${group.key}`" class="card-title">
        {{ formatBangkokDate(group.iso) }}
      </h2>
      <ol class="ledger">
        <li v-for="item in group.items" :key="item.id" class="entry">
          <time class="entry-time" :datetime="item.createdAt">
            {{ formatBangkokTime(item.createdAt) }}
          </time>
          <div class="entry-body">
            <p class="entry-headline">{{ auditHeadline(item) }}</p>
            <p class="entry-people">
              <span>{{ personLabel(item.actor) ? `โดย ${personLabel(item.actor)}` : 'โดยระบบ' }}</span>
              <span v-if="personLabel(item.target)">ให้กับ {{ personLabel(item.target) }}</span>
            </p>
          </div>
        </li>
      </ol>
    </section>

    <div v-if="!loading && !rangeReversed && (nextBefore || (errorMessage && items.length > 0))" class="more">
      <p v-if="errorMessage && items.length > 0" class="form-alert more-error" role="alert">{{ errorMessage }}</p>
      <button
        v-if="nextBefore"
        type="button"
        class="form-btn"
        :disabled="loadingMore"
        @click="loadMore"
      >
        {{ loadingMore ? 'กำลังโหลด…' : 'โหลดรายการก่อนหน้า' }}
      </button>
    </div>
  </main>
</template>

<style scoped>
.content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 960px;
  min-width: 0;
  margin: 0 auto;
  padding: 12px 0 64px;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 16px;
  line-height: 1.6;
}


.card {
  min-width: 0;
  padding: 24px;
  border-radius: 20px;
}

.card-title {
  margin: 0;
  font: 600 20px/1.35 'Prompt', sans-serif;
  color: var(--ink);
}

.text {
  margin: 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.filters {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: end;
  gap: 16px;
}

.field {
  min-width: 0;
}

.range-error {
  grid-column: 1 / -1;
  margin: 0;
}

.ledger {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}

/* The time rail: one fixed column and a rule that marks the day's sequence. */
.entry {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 16px;
  padding: 12px 0;
  border-top: 1px solid var(--line);
}

.entry:first-child {
  border-top: 0;
}

.entry-time {
  padding-top: 2px;
  border-right: 2px solid var(--edge);
  font-family: 'IBM Plex Sans', sans-serif;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.entry-body {
  min-width: 0;
  overflow-wrap: anywhere;
}

.entry-headline {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
}

.entry-people {
  display: flex;
  flex-wrap: wrap;
  column-gap: 12px;
  margin: 4px 0 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-body);
}

.failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.failed .form-error {
  margin: 0;
}

.more {
  display: grid;
  justify-items: center;
  gap: 8px;
}

.more .form-btn:not(:disabled) {
  background: var(--paper-raised);
}

.more-error {
  margin: 0;
}

@media (max-width: 767px) {
  .filters {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .field-action,
  .clear {
    grid-column: 1 / -1;
  }
}

@media (max-width: 480px) {
  .card {
    padding: 18px;
  }

  .filters {
    grid-template-columns: minmax(0, 1fr);
  }

  .entry {
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 12px;
  }
}
</style>
