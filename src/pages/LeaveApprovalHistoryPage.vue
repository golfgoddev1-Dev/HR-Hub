<script setup>
import AppLoader from '../components/AppLoader.vue'
// Approval history: the decision log. An active approver sees the requests they
// decided; HR sees every decision. The list never carries a reason — opening a
// row reads the scoped detail, which may.
import { onMounted, ref } from 'vue'
import { formatThaiDateRange, todayBangkokIso } from '../lib/thai-date.js'
import {
  HISTORY_DECISIONS,
  currentMonthRange,
  decisionLabel,
  formatHistoryDate,
  formatHistoryTime,
  historyQuery,
  mergeHistoryPages,
} from '../lib/approval-history.js'
import { errorTextOf, requestJson } from '../lib/shared-data.js'
import LeaveRequestDetail from '../components/LeaveRequestDetail.vue'
import SheetDialog from '../components/SheetDialog.vue'

const LOAD_ERROR = 'โหลดประวัติการอนุมัติไม่สำเร็จ กรุณาลองใหม่'
const DETAIL_ERROR = 'โหลดรายละเอียดใบลาไม่สำเร็จ กรุณาลองใหม่'
const EMPTY = 'ไม่พบประวัติการอนุมัติในช่วงนี้'

const initial = currentMonthRange(todayBangkokIso())
const filters = ref({
  from: initial.from,
  to: initial.to,
  decision: 'all',
  search: '',
})

const rows = ref([])
const page = ref(1)
const hasMore = ref(false)
const loading = ref(false)
const errorMessage = ref('')

const detailOpen = ref(false)
const detail = ref(null)
const detailError = ref('')
let detailCall = 0

function daysText(row) {
  const days = Number(row.days)
  if (!Number.isFinite(days)) return '—'
  return Number.isInteger(days) ? `${days} วัน` : `${days} วัน (ครึ่งวัน)`
}

async function load({ append = false } = {}) {
  if (loading.value) return
  loading.value = true
  errorMessage.value = ''

  const nextPage = append ? page.value + 1 : 1
  try {
    const data = await requestJson(
      historyQuery({
        from: filters.value.from,
        to: filters.value.to,
        decision: filters.value.decision,
        search: filters.value.search,
        page: nextPage,
      })
    )
    const incoming = Array.isArray(data.results) ? data.results : []
    rows.value = append ? mergeHistoryPages(rows.value, incoming) : incoming
    page.value = nextPage
    hasMore.value = data.hasMore === true
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

function applyFilters() {
  load()
}

function loadMore() {
  load({ append: true })
}

async function openDetail(row) {
  if (!row?.id) return
  const call = ++detailCall
  detail.value = null
  detailError.value = ''
  detailOpen.value = true

  try {
    const data = await requestJson(`/api/leave/requests/${encodeURIComponent(row.id)}`)
    if (call === detailCall) detail.value = data.request
  } catch (error) {
    if (call === detailCall) detailError.value = errorTextOf(error, DETAIL_ERROR)
  }
}

/** A reply that lands after closing is dropped, so the sheet never reopens itself. */
function closeDetail() {
  detailCall += 1
  detailOpen.value = false
}

onMounted(load)
</script>

<template>
  <main class="content paper-page">
    <div class="head">
      <div>
        <h1 class="form-title">ประวัติการอนุมัติ</h1>
        <p class="sub">ใบลาที่ตัดสินแล้ว · ไม่รวมใบลาที่รออนุมัติ</p>
      </div>
    </div>

    <form class="filters" aria-label="ตัวกรองประวัติการอนุมัติ" @submit.prevent="applyFilters">
      <label class="filter">
        <span class="form-label">ตั้งแต่วันที่</span>
        <input v-model="filters.from" type="date" class="form-control" />
      </label>

      <label class="filter">
        <span class="form-label">ถึงวันที่</span>
        <input v-model="filters.to" type="date" class="form-control" />
      </label>

      <label class="filter">
        <span class="form-label">การตัดสินใจ</span>
        <select v-model="filters.decision" class="form-control">
          <option value="all">ทั้งหมด</option>
          <option
            v-for="decision in HISTORY_DECISIONS.filter((value) => value !== 'all')"
            :key="decision"
            :value="decision"
          >
            {{ decisionLabel(decision) }}
          </option>
        </select>
      </label>

      <label class="filter filter-search">
        <span class="form-label">ค้นหาชื่อ</span>
        <input
          v-model="filters.search"
          type="search"
          class="form-control"
          maxlength="100"
          placeholder="ชื่อพนักงาน"
        />
      </label>

      <button type="submit" class="form-btn form-btn--primary" :disabled="loading">
        {{ loading ? 'กำลังโหลด…' : 'ค้นหา' }}
      </button>
    </form>

    <AppLoader v-if="loading && rows.length === 0" label="กำลังโหลด…" />
    <v-alert v-else-if="errorMessage" type="error" variant="tonal">{{ errorMessage }}</v-alert>
    <p v-else-if="rows.length === 0" class="hint">{{ EMPTY }}</p>

    <section v-else class="history" aria-label="รายการประวัติการอนุมัติ">
      <div class="history-head" aria-hidden="true">
        <span>วันที่ตัดสิน</span>
        <span>พนักงาน</span>
        <span>แผนก</span>
        <span>ประเภทการลา</span>
        <span>ช่วงวันที่</span>
        <span>จำนวนวัน</span>
        <span>การตัดสินใจ</span>
      </div>

      <button
        v-for="row in rows"
        :key="row.id"
        type="button"
        class="history-row"
        @click="openDetail(row)"
      >
        <span class="cell cell-when">
          <span class="when-date">{{ formatHistoryDate(row.decidedAt) }}</span>
          <span class="when-time">{{ formatHistoryTime(row.decidedAt) }}</span>
        </span>
        <span class="cell cell-name">{{ row.employeeName || '—' }}</span>
        <span class="cell">{{ row.departmentName || '—' }}</span>
        <span class="cell">{{ row.leaveTypeName || '—' }}</span>
        <span class="cell">{{ formatThaiDateRange(row.startDate, row.endDate) }}</span>
        <span class="cell">{{ daysText(row) }}</span>
        <span
          class="cell decision"
          :class="row.decision === 'approved' ? 'is-approved' : 'is-rejected'"
        >
          {{ decisionLabel(row.decision) }}
        </span>
      </button>

      <button v-if="hasMore" type="button" class="form-btn more-btn" :disabled="loading" @click="loadMore">
        {{ loading ? 'กำลังโหลด…' : 'โหลดเพิ่ม' }}
      </button>
    </section>

    <SheetDialog :open="detailOpen" title="รายละเอียดใบลา" @close="closeDetail">
      <p v-if="detailError" class="form-error" role="alert">{{ detailError }}</p>
      <LeaveRequestDetail v-else-if="detail" :request="detail" />
      <AppLoader v-else label="กำลังโหลด…" />
    </SheetDialog>
  </main>
</template>

<style scoped>
.content {
  padding: 28px 0 64px;
}

.head {
  margin-bottom: 20px;
}

.sub {
  margin: 4px 0 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(168px, 100%), 1fr));
  gap: 16px;
  align-items: end;
  margin-bottom: 20px;
  padding: 24px;
  border-radius: 20px;
}

.filter {
  min-width: 0;
}

/* A native date field is 2px taller than a select; one height keeps the row level. */
.filter .form-control {
  height: 50px;
}

.hint {
  margin: 0;
  font-size: 16px;
  color: var(--ink-body);
}

.history {
  display: grid;
  gap: 8px;
}

.history-head {
  display: none;
}

.history-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 12px;
  width: 100%;
  min-height: 44px;
  padding: 12px 16px;
  border: 1px solid var(--paper-edge);
  border-radius: 14px;
  background: var(--paper);
  color: var(--ink);
  font-family: inherit;
  font-size: 15px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
}

.cell {
  min-width: 0;
  overflow-wrap: anywhere;
}

.cell-when {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  grid-column: 1 / -1;
}

.when-date,
.cell-name {
  font-weight: 700;
}

.when-time {
  color: var(--ink-muted);
}

.decision {
  justify-self: start;
  align-self: start;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.is-approved {
  background: #e6f4ec;
  color: #1c6b3f;
}

.is-rejected {
  background: #fdecec;
  color: var(--danger);
}

.more-btn {
  justify-self: center;
  margin-top: 8px;
  background: var(--paper);
}

@media (min-width: 768px) {
  .history-head,
  .history-row {
    grid-template-columns: 120px 1.3fr 0.9fr 1fr 1.6fr 80px 96px;
    align-items: center;
  }

  .history-head {
    display: grid;
    gap: 12px;
    padding: 12px 16px;
    border-radius: 14px;
    background: var(--ink);
    font-size: 14px;
    font-weight: 600;
    color: var(--on-ink);
  }

  .cell-when {
    grid-column: auto;
    display: grid;
  }

  .decision {
    align-self: center;
  }
}

@media (max-width: 520px) {
  .filters {
    padding: 16px;
  }
}

@media (hover: hover) and (pointer: fine) {
  .history-row:hover {
    border-color: var(--ink);
    background: var(--paper-raised);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .history-row {
    transition: background-color var(--motion-release) ease, border-color var(--motion-release) ease;
  }
}

@media (prefers-reduced-motion: reduce) {
  .history-row {
    transition: none;
  }
}
</style>
