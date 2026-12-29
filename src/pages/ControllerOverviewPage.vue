<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, reactive, ref } from 'vue'

const LOAD_ERROR_MESSAGE = 'ไม่สามารถโหลดข้อมูลภาพรวมได้ กรุณาลองใหม่'
const PENDING_ERROR_MESSAGE = 'ไม่สามารถโหลดรายชื่อที่ยังไม่ลงทะเบียนได้ กรุณาลองใหม่'

const PHASE_LABEL = {
  not_open: 'ยังไม่เปิด',
  open: 'กำลังเปิดรับ',
  closed: 'ปิดรับแล้ว',
  none: 'ยังไม่กำหนดเวลา',
}

const STATUS_FIELDS = [
  { key: 'attended', label: 'เข้าร่วมประชุม', tone: 'ok' },
  { key: 'not_attended', label: 'ไม่เข้าร่วม', tone: 'muted' },
  { key: 'urgent_busy', label: 'ติดงานด่วน', tone: 'warn' },
  { key: 'leave', label: 'ลาประชุม', tone: 'info' },
]

const overview = ref(null)
const loading = ref(true)
const errorMessage = ref('')
const pending = reactive({
  sup: { open: false, loading: false, loaded: false, error: '', items: [] },
  monthly: { open: false, loading: false, loaded: false, error: '', items: [] },
})
const sup = computed(() => overview.value?.today?.sup ?? null)
const cards = computed(() => [
  { code: 'sup', title: 'ประชุมหัวหน้างาน วันนี้', empty: 'วันนี้ไม่มีการประชุมหัวหน้างาน', data: sup.value },
  { code: 'monthly', title: 'ประชุม Monthly วันนี้', empty: 'ยังไม่ได้ตั้งรอบวันนี้', data: overview.value?.today?.monthly ?? null },
])
const dateText = computed(() => overview.value?.today?.dateText ?? '')
const rosterCount = computed(() => sup.value?.rosterCount ?? 0)

async function requestJson(url) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  return { ok: response.ok, data }
}

function resetPending() {
  for (const code of ['sup', 'monthly']) {
    pending[code] = { open: false, loading: false, loaded: false, error: '', items: [] }
  }
}

async function loadOverview() {
  loading.value = true
  errorMessage.value = ''
  try {
    const { ok, data } = await requestJson('/api/meeting/overview')
    if (!ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR_MESSAGE
      return
    }
    overview.value = data
    resetPending()
  } catch {
    errorMessage.value = LOAD_ERROR_MESSAGE
  } finally {
    loading.value = false
  }
}

async function loadPending(code) {
  const state = pending[code]
  state.loading = true
  state.error = ''
  try {
    const { ok, data } = await requestJson(`/api/meeting/overview/pending?code=${code}`)
    if (!ok || data.ok !== true) {
      state.error = PENDING_ERROR_MESSAGE
      return
    }
    state.items = Array.isArray(data.pending) ? data.pending : []
    state.loaded = true
  } catch {
    state.error = PENDING_ERROR_MESSAGE
  } finally {
    state.loading = false
  }
}

async function togglePending(code) {
  const state = pending[code]
  if (state.open) {
    state.open = false
    return
  }
  state.open = true
  if (!state.loaded) await loadPending(code)
}

function pendingCount(card) {
  const total = card?.counts?.total ?? 0
  const roster = card?.rosterCount ?? 0
  return Math.max(roster - total, 0)
}

function formatWindow(card) {
  if (!card?.openTime || !card?.cutoffTime) return 'ยังไม่กำหนดเวลา'
  return `${card.openTime}–${card.cutoffTime} น.`
}

function phaseLabel(card) {
  return PHASE_LABEL[card?.phase] ?? PHASE_LABEL.none
}

loadOverview()
</script>

<template>
  <main class="page-main paper-page">
    <div class="page-head">
      <div>
        <h1 class="form-title">ภาพรวมการประชุม</h1>
        <p class="sub">สวัสดี ผู้ควบคุมการประชุม</p>
        <p v-if="dateText" class="today-text">{{ dateText }}</p>
      </div>
      <button type="button" class="form-btn" :disabled="loading" @click="loadOverview">
        {{ loading ? 'กำลังโหลด…' : 'รีเฟรช' }}
      </button>
    </div>

    <p v-if="errorMessage" class="form-alert page-alert" role="alert">{{ errorMessage }}</p>

    <AppLoader v-if="loading && !overview" label="กำลังโหลดภาพรวม…" />

    <template v-else-if="overview">
      <section v-for="card in cards" :key="card.code" class="card">
        <div class="card-head">
          <h2 class="card-title">{{ card.title }}</h2>
          <span v-if="card.data?.hasSession" class="phase-badge" :class="`phase-${card.data.phase}`">
            {{ phaseLabel(card.data) }}
          </span>
        </div>

        <template v-if="!card.data?.hasSession">
          <p class="text">{{ card.empty }}</p>
          <RouterLink
            v-if="card.code === 'monthly'"
            to="/meeting/controller/qr?type=monthly"
            class="form-btn card-action"
          >
            ตั้งรอบ Monthly
          </RouterLink>
        </template>

        <template v-else>
          <p class="text">ช่วงเวลาลงทะเบียน {{ formatWindow(card.data) }}</p>

          <dl class="count-grid">
            <div v-for="field in STATUS_FIELDS" :key="field.key" class="count-item">
              <dt class="count-label">
                <span class="count-dot" :class="`tone-${field.tone}`" aria-hidden="true"></span>{{ field.label }}
              </dt>
              <dd class="count-value">{{ card.data.counts?.[field.key] ?? 0 }}</dd>
            </div>
          </dl>

          <div class="pending-row">
            <span class="pending-text">ยังไม่ลงทะเบียน: {{ pendingCount(card.data) }} คน</span>
            <button
              type="button"
              class="form-btn pending-toggle"
              :aria-expanded="pending[card.code].open"
              :aria-label="`${pending[card.code].open ? 'ซ่อนรายชื่อ' : 'ดูรายชื่อ'} ${card.title}`"
              @click="togglePending(card.code)"
            >
              {{ pending[card.code].open ? 'ซ่อนรายชื่อ' : 'ดูรายชื่อ' }}
            </button>
          </div>

          <div v-if="pending[card.code].open" class="pending-box">
            <AppLoader v-if="pending[card.code].loading" label="กำลังโหลดรายชื่อ…" />
            <div v-else-if="pending[card.code].error" class="pending-error">
              <p class="form-error" role="alert">{{ pending[card.code].error }}</p>
              <button type="button" class="form-btn" @click="loadPending(card.code)">ลองใหม่</button>
            </div>
            <p v-else-if="!pending[card.code].items.length" class="text">ไม่มีรายชื่อที่ยังไม่ลงทะเบียน</p>
            <ul v-else class="pending-list">
              <li
                v-for="person in pending[card.code].items"
                :key="`${person.fullName}-${person.positionName}`"
                class="pending-item"
              >
                <span class="person-name">{{ person.fullName }}</span>
                <span class="person-sub">{{ person.departmentName }} · {{ person.positionName }}</span>
              </li>
            </ul>
          </div>
        </template>
      </section>

      <section class="card">
        <div class="card-head">
          <h2 class="card-title">รายชื่อประชุม</h2>
          <span class="count-tag">{{ rosterCount }} คน</span>
        </div>
        <p class="text">รายชื่อนี้ใช้กับทั้งประชุมหัวหน้างานและประชุม Monthly</p>
        <RouterLink to="/meeting/controller/roster" class="form-btn card-action">จัดการรายชื่อ</RouterLink>
      </section>

      <section class="card quick-actions">
        <RouterLink to="/meeting/controller/qr" class="form-btn form-btn--primary">ดู QR</RouterLink>
        <RouterLink to="/meeting/controller/qr?type=monthly" class="form-btn">ตั้งรอบ Monthly</RouterLink>
      </section>
    </template>
  </main>
</template>

<style scoped>
.page-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding: 12px 0 64px;
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: flex-start;
  justify-content: space-between;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.today-text {
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}

.page-alert {
  margin: 0;
}

.card {
  min-width: 0;
  padding: 20px;
  border-radius: 20px;
}

.card-title {
  margin: 0;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-bottom: 16px;
}

.count-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--scene);
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.phase-badge {
  padding: 4px 12px;
  border-radius: 999px;
  background: #f1f1f1;
  color: #5f5f5f;
  font-size: 14px;
  font-weight: 600;
}

.phase-not_open { background: #fff2df; color: #8a4b06; }
.phase-open { background: #e6f4ec; color: #1c6b3f; }

.text {
  margin: 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.count-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 16px 0;
}

.count-item {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.count-label {
  font-size: 14px;
  color: var(--ink-body);
}

/* The dot repeats the label for the eye; the words carry the meaning. */
.count-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 6px;
  border-radius: 50%;
}

.tone-ok { background: #1f7a4d; }
.tone-muted { background: var(--edge); }
.tone-warn { background: #c97f14; }
.tone-info { background: #3a6bb0; }

.count-value {
  margin: 0;
  color: var(--ink);
  font: 600 28px/1.2 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
}

.pending-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.pending-text {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.pending-box {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.pending-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.pending-error .form-error {
  margin: 0;
}

.pending-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
  gap: 12px 20px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.pending-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.person-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.person-sub {
  font-size: 14px;
  color: var(--ink-muted);
}

.card-action {
  margin-top: 16px;
}

.quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

@media (max-width: 1023px) {
  .count-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 480px) {
  .quick-actions .form-btn {
    width: 100%;
  }
}
</style>
