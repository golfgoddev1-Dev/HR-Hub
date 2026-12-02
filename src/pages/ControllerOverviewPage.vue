<script setup>
import { computed, reactive, ref } from 'vue'


const LOAD_ERROR_MESSAGE = 'ไม่สามารถโหลดข้อมูลภาพรวมได้ กรุณาลองใหม่'
const PENDING_ERROR_MESSAGE = 'ไม่สามารถโหลดรายชื่อที่ยังไม่ลงทะเบียนได้ กรุณาลองใหม่'
const UNLOCK_ERROR_MESSAGE = 'ไม่สามารถปลดล็อกได้ กรุณาลองใหม่'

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
const locks = reactive({
  sup: { open: false, loading: false, loaded: false, error: '', unlockError: '', items: [] },
  monthly: { open: false, loading: false, loaded: false, error: '', unlockError: '', items: [] },
})

const sup = computed(() => overview.value?.today?.sup ?? null)
const monthly = computed(() => overview.value?.today?.monthly ?? null)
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
  resetLocks()
}

function resetLocks() {
  for (const code of ['sup', 'monthly']) {
    locks[code] = { open: false, loading: false, loaded: false, error: '', unlockError: '', items: [] }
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

function formatLockTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

async function loadLocks(code) {
  const state = locks[code]
  state.loading = true
  state.error = ''
  try {
    const { ok, data } = await requestJson(`/api/meeting/overview/locks?code=${code}`)
    if (!ok || data.ok !== true) {
      state.error = PENDING_ERROR_MESSAGE
      return
    }
    state.items = Array.isArray(data.locks)
      ? data.locks.map((lock) => ({ ...lock, unlocking: false }))
      : []
    state.loaded = true
  } catch {
    state.error = PENDING_ERROR_MESSAGE
  } finally {
    state.loading = false
  }
}

async function toggleLocks(code) {
  const state = locks[code]
  if (state.open) {
    state.open = false
    return
  }
  state.open = true
  state.unlockError = ''
  if (!state.loaded) await loadLocks(code)
}

async function unlockDevice(code, lockId) {
  const state = locks[code]
  const item = state.items.find((i) => i.lockId === lockId)
  if (item) item.unlocking = true
  state.unlockError = ''
  try {
    const response = await fetch('/api/meeting/device-lock/unlock', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lockId }),
    })
    let data = {}
    try {
      data = await response.json()
    } catch {
      data = {}
    }
    if (!response.ok || data.ok !== true) {
      state.unlockError = typeof data.message === 'string' ? data.message : UNLOCK_ERROR_MESSAGE
      // 400 means the worker found no matching active lock - another
      // controller already unlocked it first - so it is no longer locked.
      if (response.status === 400) {
        state.items = state.items.filter((i) => i.lockId !== lockId)
      }
      return
    }
    state.items = state.items.filter((i) => i.lockId !== lockId)
  } catch {
    state.unlockError = UNLOCK_ERROR_MESSAGE
  } finally {
    if (item) item.unlocking = false
  }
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
      <main class="page-main">
        <div class="page-head">
          <div>
            <h1>ภาพรวมการประชุม</h1>
            <p class="greeting">สวัสดี ผู้ควบคุมการประชุม</p>
            <p v-if="dateText" class="today-text">{{ dateText }}</p>
          </div>
          <v-btn variant="outlined" color="primary" :loading="loading" @click="loadOverview">
            รีเฟรช
          </v-btn>
        </div>

        <v-alert
          v-if="errorMessage"
          type="error"
          variant="tonal"
          density="comfortable"
          class="page-alert"
        >
          {{ errorMessage }}
        </v-alert>

        <div v-if="loading && !overview" class="state-box">
          <v-progress-circular indeterminate color="primary" size="26" />
          <span>กำลังโหลดภาพรวม…</span>
        </div>

        <template v-else-if="overview">
          <section class="card">
            <div class="card-head">
              <h2 class="card-title">ประชุมหัวหน้างาน วันนี้</h2>
              <span v-if="sup?.hasSession" class="phase-badge" :class="`phase-${sup.phase}`">
                {{ phaseLabel(sup) }}
              </span>
            </div>

            <p v-if="!sup?.hasSession" class="empty-text">วันนี้ไม่มีการประชุมหัวหน้างาน</p>

            <template v-else>
              <p class="window-line">ช่วงเวลาลงทะเบียน {{ formatWindow(sup) }}</p>

              <div class="count-grid">
                <div v-for="field in STATUS_FIELDS" :key="field.key" class="count-item" :class="`tone-${field.tone}`">
                  <span class="count-label">{{ field.label }}</span>
                  <span class="count-value">{{ sup.counts?.[field.key] ?? 0 }}</span>
                </div>
              </div>

              <div class="pending-row">
                <span class="pending-text">ยังไม่ลงทะเบียน: {{ pendingCount(sup) }} คน</span>
                <v-btn size="small" variant="tonal" color="primary" @click="togglePending('sup')">
                  {{ pending.sup.open ? 'ซ่อนรายชื่อ' : 'ดูรายชื่อ' }}
                </v-btn>
              </div>

              <div v-if="pending.sup.open" class="pending-box">
                <div v-if="pending.sup.loading" class="state-box">
                  <v-progress-circular indeterminate color="primary" size="22" />
                  <span>กำลังโหลดรายชื่อ…</span>
                </div>
                <p v-else-if="pending.sup.error" class="inline-error" role="alert">{{ pending.sup.error }}</p>
                <p v-else-if="!pending.sup.items.length" class="empty-text">ไม่มีรายชื่อที่ยังไม่ลงทะเบียน</p>
                <ul v-else class="pending-list">
                  <li v-for="person in pending.sup.items" :key="`${person.fullName}-${person.positionName}`" class="pending-item">
                    <span class="person-name">{{ person.fullName }}</span>
                    <span class="person-sub">{{ person.departmentName }} · {{ person.positionName }}</span>
                  </li>
                </ul>
              </div>

              <div class="pending-row">
                <span class="pending-text" v-if="!locks.sup.loaded">เครื่องที่ถูกล็อกวันนี้</span>
                <span class="pending-text" v-else>เครื่องที่ถูกล็อกวันนี้: {{ locks.sup.items.length }} เครื่อง</span>
                <v-btn size="small" variant="tonal" color="primary" @click="toggleLocks('sup')">
                  {{ locks.sup.open ? 'ซ่อนรายการ' : 'ดูรายการ' }}
                </v-btn>
              </div>

              <div v-if="locks.sup.open" class="pending-box">
                <div v-if="locks.sup.loading" class="state-box">
                  <v-progress-circular indeterminate color="primary" size="22" />
                  <span>กำลังโหลดรายการ…</span>
                </div>
                <template v-else-if="locks.sup.error">
                  <p class="inline-error" role="alert">{{ locks.sup.error }}</p>
                </template>
                <template v-else>
                  <p v-if="locks.sup.unlockError" class="inline-error" role="alert">{{ locks.sup.unlockError }}</p>
                  <p v-if="!locks.sup.items.length" class="empty-text">ไม่มีเครื่องที่ถูกล็อก</p>
                  <ul v-else class="pending-list">
                    <li v-for="lock in locks.sup.items" :key="lock.lockId" class="pending-item lock-item">
                      <div class="lock-item-info">
                        <span class="person-name">{{ lock.fullName }}</span>
                        <span class="person-sub">ลงทะเบียนเมื่อ {{ formatLockTime(lock.lockedAt) }}</span>
                      </div>
                      <v-btn
                        size="small"
                        variant="outlined"
                        color="primary"
                        :disabled="lock.unlocking"
                        :loading="lock.unlocking"
                        @click="unlockDevice('sup', lock.lockId)"
                      >
                        ปลดล็อก
                      </v-btn>
                    </li>
                  </ul>
                </template>
              </div>
            </template>
          </section>

          <section class="card">
            <div class="card-head">
              <h2 class="card-title">ประชุม Monthly วันนี้</h2>
              <span v-if="monthly?.hasSession" class="phase-badge" :class="`phase-${monthly.phase}`">
                {{ phaseLabel(monthly) }}
              </span>
            </div>

            <template v-if="!monthly?.hasSession">
              <p class="empty-text">ยังไม่ได้ตั้งรอบวันนี้</p>
              <v-btn
                color="primary"
                class="card-action"
                to="/meeting/controller/qr?type=monthly"
              >
                ตั้งรอบ Monthly
              </v-btn>
            </template>

            <template v-else>
              <p class="window-line">ช่วงเวลาลงทะเบียน {{ formatWindow(monthly) }}</p>

              <div class="count-grid">
                <div v-for="field in STATUS_FIELDS" :key="field.key" class="count-item" :class="`tone-${field.tone}`">
                  <span class="count-label">{{ field.label }}</span>
                  <span class="count-value">{{ monthly.counts?.[field.key] ?? 0 }}</span>
                </div>
              </div>

              <div class="pending-row">
                <span class="pending-text">ยังไม่ลงทะเบียน: {{ pendingCount(monthly) }} คน</span>
                <v-btn size="small" variant="tonal" color="primary" @click="togglePending('monthly')">
                  {{ pending.monthly.open ? 'ซ่อนรายชื่อ' : 'ดูรายชื่อ' }}
                </v-btn>
              </div>

              <div v-if="pending.monthly.open" class="pending-box">
                <div v-if="pending.monthly.loading" class="state-box">
                  <v-progress-circular indeterminate color="primary" size="22" />
                  <span>กำลังโหลดรายชื่อ…</span>
                </div>
                <p v-else-if="pending.monthly.error" class="inline-error" role="alert">{{ pending.monthly.error }}</p>
                <p v-else-if="!pending.monthly.items.length" class="empty-text">ไม่มีรายชื่อที่ยังไม่ลงทะเบียน</p>
                <ul v-else class="pending-list">
                  <li v-for="person in pending.monthly.items" :key="`${person.fullName}-${person.positionName}`" class="pending-item">
                    <span class="person-name">{{ person.fullName }}</span>
                    <span class="person-sub">{{ person.departmentName }} · {{ person.positionName }}</span>
                  </li>
                </ul>
              </div>

              <div class="pending-row">
                <span class="pending-text" v-if="!locks.monthly.loaded">เครื่องที่ถูกล็อกวันนี้</span>
                <span class="pending-text" v-else>เครื่องที่ถูกล็อกวันนี้: {{ locks.monthly.items.length }} เครื่อง</span>
                <v-btn size="small" variant="tonal" color="primary" @click="toggleLocks('monthly')">
                  {{ locks.monthly.open ? 'ซ่อนรายการ' : 'ดูรายการ' }}
                </v-btn>
              </div>

              <div v-if="locks.monthly.open" class="pending-box">
                <div v-if="locks.monthly.loading" class="state-box">
                  <v-progress-circular indeterminate color="primary" size="22" />
                  <span>กำลังโหลดรายการ…</span>
                </div>
                <template v-else-if="locks.monthly.error">
                  <p class="inline-error" role="alert">{{ locks.monthly.error }}</p>
                </template>
                <template v-else>
                  <p v-if="locks.monthly.unlockError" class="inline-error" role="alert">{{ locks.monthly.unlockError }}</p>
                  <p v-if="!locks.monthly.items.length" class="empty-text">ไม่มีเครื่องที่ถูกล็อก</p>
                  <ul v-else class="pending-list">
                    <li v-for="lock in locks.monthly.items" :key="lock.lockId" class="pending-item lock-item">
                      <div class="lock-item-info">
                        <span class="person-name">{{ lock.fullName }}</span>
                        <span class="person-sub">ลงทะเบียนเมื่อ {{ formatLockTime(lock.lockedAt) }}</span>
                      </div>
                      <v-btn
                        size="small"
                        variant="outlined"
                        color="primary"
                        :disabled="lock.unlocking"
                        :loading="lock.unlocking"
                        @click="unlockDevice('monthly', lock.lockId)"
                      >
                        ปลดล็อก
                      </v-btn>
                    </li>
                  </ul>
                </template>
              </div>
            </template>
          </section>

          <section class="card">
            <div class="card-head">
              <h2 class="card-title">รายชื่อประชุม</h2>
              <span class="count-tag">{{ rosterCount }} คน</span>
            </div>
            <p class="card-text">รายชื่อนี้ใช้กับทั้งประชุมหัวหน้างานและประชุม Monthly</p>
            <v-btn
              variant="outlined"
              color="primary"
              class="card-action"
              to="/meeting/controller/roster"
            >
              จัดการรายชื่อ
            </v-btn>
          </section>

          <section class="quick-actions">
            <v-btn color="primary" to="/meeting/controller/qr">ดู QR</v-btn>
            <v-btn variant="outlined" color="primary" to="/meeting/controller/qr?type=monthly">
              ตั้งรอบ Monthly
            </v-btn>
          </section>
        </template>
      </main>
</template>

<style scoped>

/* Vuetify's default button height is 36px here; the page's action rows grow to
   the 44px tap target instead of the label shrinking. */
:deep(.v-btn) {
  min-height: 44px;
}

.page-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;
}

.page-head h1 {
  margin: 0 0 6px;
  font-size: var(--controller-h1-size, 26px);
  font-weight: 600;
  color: #115447;
}

.greeting {
  margin: 0 0 4px;
  font-size: 15px;
  color: #3d4f49;
}

.today-text {
  margin: 0;
  font-size: 14px;
  color: #1f6f5e;
  font-weight: 600;
}

.page-alert {
  margin-bottom: 4px;
}

.state-box {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px;
  color: #4b5b55;
  font-size: 14px;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  background: #ffffff;
  border: 1px solid #e3e8e6;
  border-radius: 18px;
  box-shadow: 0 10px 24px rgba(16, 40, 35, 0.06);
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.card-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: #115447;
}

.count-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: #eaf3ef;
  color: #115447;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.phase-badge {
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.phase-not_open {
  background: #fdf1e4;
  color: #a75c11;
}

.phase-open {
  background: #e4f5ec;
  color: #176c5b;
}

.phase-closed {
  background: #f1f3f2;
  color: #5d6d67;
}

.phase-none {
  background: #f1f3f2;
  color: #8a9793;
}

.window-line {
  margin: 0;
  font-size: 14px;
  color: #3d4f49;
}

.empty-text {
  margin: 0;
  font-size: 14px;
  color: #6b7a75;
}

.card-text {
  margin: 0;
  font-size: 14px;
  color: #6b7a75;
}

.count-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.count-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid #eef1ef;
  min-width: 0;
}

.count-label {
  font-size: 12px;
  color: #5d6d67;
}

.count-value {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.1;
}

.tone-ok .count-value {
  color: #176c5b;
}

.tone-muted .count-value {
  color: #6b7a75;
}

.tone-warn .count-value {
  color: #c46a12;
}

.tone-info .count-value {
  color: #1f5f9c;
}

.pending-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 12px;
  background: #f7faf8;
  border: 1px solid #eef1ef;
}

.pending-text {
  font-size: 14px;
  font-weight: 600;
  color: #115447;
}

.pending-box {
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid #eef1ef;
}

.pending-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.pending-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.person-name {
  font-size: 15px;
  font-weight: 600;
  color: #12251f;
}

.person-sub {
  font-size: 13px;
  color: #6b7a75;
}

.lock-item {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.lock-item-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.inline-error {
  margin: 0;
  font-size: 14px;
  color: #b3261e;
}

.card-action {
  align-self: flex-start;
}

.quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

@media (max-width: 1023px) {
  .count-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
