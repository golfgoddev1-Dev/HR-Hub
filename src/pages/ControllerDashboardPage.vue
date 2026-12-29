<script setup>
import AppLoader from '../components/AppLoader.vue'
import FormDialog from '../components/FormDialog.vue'
import { computed, nextTick, reactive, ref } from 'vue'

const LOAD_ERROR_MESSAGE = 'ไม่สามารถโหลดแดชบอร์ดได้ กรุณาลองใหม่'
const DEPT_ERROR_MESSAGE = 'ไม่สามารถโหลดรายชื่อแผนกได้ กรุณาลองใหม่'
const REASON_ERROR_MESSAGE = 'ไม่สามารถดูเหตุผลได้ กรุณาลองใหม่'
const PIN_FORMAT_MESSAGE = 'กรอก PIN เป็นตัวเลข 6 หลัก'
const NO_DATA_MESSAGE = 'ยังไม่มีข้อมูลในระบบ'
const EMPTY_DEPT_MESSAGE = 'ไม่มีรายชื่อในแผนกนี้'
const NO_REASON_TEXT = 'ไม่ระบุเหตุผล'
const DASH = '-'
const REASON_STATUSES = ['ติดงานด่วน', 'ลาประชุม']
const NOT_YET_LABEL = 'ยังไม่ลงทะเบียน'
const STATUS_TONE = {
  เข้าร่วมประชุม: 'ok',
  ไม่เข้าร่วม: 'muted',
  ติดงานด่วน: 'warn',
  ลาประชุม: 'info',
  [NOT_YET_LABEL]: 'muted',
}
const TONES = ['ok', 'muted', 'warn', 'info']
const TABS = [
  { code: 'sup', label: 'ประชุมหัวหน้างาน' },
  { code: 'monthly', label: 'ประชุม Monthly' },
]
const MODES = [
  { key: 'day', label: 'วัน' },
  { key: 'month', label: 'เดือน' },
  { key: 'year', label: 'ปี' },
]
const TOP_STATUS_LABEL = {
  not_attended: 'ไม่เข้าร่วม',
  urgent_busy: 'ติดงานด่วน',
  leave: 'ลาประชุม',
}

const code = ref('sup')
const mode = ref('day')
const value = ref('')
const cycleOptions = ref([])
const dash = ref(null)
const loading = ref(true)
const errorMessage = ref('')
const updatedText = ref('')

const drawer = reactive({ open: false, loading: false, error: '', dept: '', data: null })
let deptRequestId = 0
const pinForm = reactive({ open: false, employeeId: '', name: '', pin: '', busy: false, error: '' })
const reasons = reactive({})

const monthly = reactive({ month: '', options: [], loading: false, error: '', data: null })

const STATUS_ICON = { เข้าร่วมประชุม: 'check_circle', ไม่เข้าร่วม: 'cancel', ติดงานด่วน: 'engineering', ลาประชุม: 'event_busy' }
const SHORT_LABEL = { เข้าร่วมประชุม: 'เข้าร่วม', ไม่เข้าร่วม: 'ไม่เข้า', ติดงานด่วน: 'งานด่วน', ลาประชุม: 'ลา' }
// Same four fills as the .fill-* rules: told apart with colour-blind vision too.
const DONUT_COLORS = { ok: '#1f7a4d', muted: '#c4bab6', warn: '#c97f14', info: '#3a6bb0' }
const QUORUM_TARGET = 80
const DONUT_C = 2 * Math.PI * 40
const GAUGE_C = 2 * Math.PI * 32

const registeredCount = computed(() => dash.value?.today?.registered ?? 0)
const rosterCount = computed(() => dash.value?.rosterCount ?? 0)
const registeredPct = computed(() =>
  rosterCount.value ? Math.round((registeredCount.value / rosterCount.value) * 1000) / 10 : 0,
)
const quorumOk = computed(() => registeredPct.value > QUORUM_TARGET)
const gaugeOffset = computed(() => GAUGE_C * (1 - Math.min(registeredPct.value, 100) / 100))

function countOf(label) {
  return dash.value?.today?.byStatus?.[label] ?? 0
}

function shareOf(count, base) {
  return base ? Math.round((count / base) * 1000) / 10 : 0
}

function segWidth(count) {
  return rosterCount.value ? `${(count / rosterCount.value) * 100}%` : '0%'
}

function isCurrentCycle(cycle) {
  return currentIsThisPeriod.value && cycle.key === (dash.value?.current?.key ?? '')
}

const donutSegments = computed(() => {
  const labels = dash.value?.statuses ?? []
  const total = labels.reduce((sum, label) => sum + countOf(label), 0)
  // A sliver of the card shows between neighbours; one full ring has none.
  const gap = labels.filter((label) => countOf(label) > 0).length > 1 ? 2 : 0
  let consumed = 0
  return labels.map((label) => {
    const count = countOf(label)
    const length = total ? (count / total) * DONUT_C : 0
    const seg = { label, count, tone: toneOfStatus(label), length: Math.max(length - gap, 0), offset: -consumed }
    consumed += length
    return seg
  })
})

const historyOptions = computed(() =>
  cycleOptions.value.length > 0 ? cycleOptions.value : dash.value?.history?.options ?? [],
)

const maxTotal = computed(() => {
  const cycles = dash.value?.history?.cycles ?? []
  return cycles.reduce((max, cycle) => Math.max(max, cycle.total ?? 0), 0)
})

const currentIsThisPeriod = computed(() => {
  const key = dash.value?.current?.key ?? ''
  const todayKey = dash.value?.todayKey ?? ''
  if (!key || !todayKey) return false
  return code.value === 'monthly' ? key === todayKey.slice(0, 7) : key === todayKey
})

const cycleHeading = computed(() => {
  const current = dash.value?.current ?? null
  if (!current) return ''
  if (!current.key) return current.label ?? ''
  if (currentIsThisPeriod.value) return code.value === 'monthly' ? 'เดือนนี้' : 'วันนี้'
  return `รอบล่าสุด: ${current.label}`
})

const peopleGroups = computed(() => {
  const people = drawer.data?.people ?? []
  const statuses = [...(dash.value?.statuses ?? []), NOT_YET_LABEL]
  return statuses
    .map((status) => ({
      status,
      people: people.filter((person) => person.status === status),
    }))
    .filter((group) => group.people.length > 0)
})

const topByDept = computed(() => {
  const entries = monthly.data?.top ?? []
  const groups = []
  const byName = new Map()
  for (const entry of entries) {
    const group = byName.get(entry.dept) ?? { name: entry.dept, cells: [] }
    group.cells.push(entry)
    byName.set(entry.dept, group)
  }
  for (const name of [...byName.keys()].sort((a, b) => a.localeCompare(b, 'th'))) {
    groups.push(byName.get(name))
  }
  return groups
})

async function requestJson(method, url, body) {
  const options = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  }
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }
  const response = await fetch(url, options)
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  return { ok: response.ok, data }
}

function formatUpdated(iso) {
  if (typeof iso !== 'string' || iso.length === 0) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const day = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date)
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
  return `${day} · ${time} น.`
}

function percent(rate) {
  const value = Number(rate)
  if (!Number.isFinite(value) || value <= 0) return '0%'
  const clamped = Math.min(value, 1)
  return `${Math.round(clamped * 1000) / 10}%`
}

function rateScale(rate) {
  const value = Number(rate)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, 1)
}

function toneOfStatus(label) {
  return STATUS_TONE[label] ?? 'muted'
}

function segmentsOf(cycle) {
  const counts = cycle?.counts ?? {}
  const statuses = dash.value?.statuses ?? []
  return statuses.map((label, index) => ({
    key: TONES[index] ?? 'muted',
    label,
    count: counts[
      ['attended', 'not_attended', 'urgent_busy', 'leave'][index]
    ] ?? 0,
  }))
}

function barHeight(total) {
  if (!maxTotal.value || !total) return '0%'
  return `${Math.max((total / maxTotal.value) * 100, 3)}%`
}

async function loadCycleOptions() {
  try {
    const { ok, data } = await requestJson(
      'GET',
      `/api/meeting/dashboard/cycles?code=${encodeURIComponent(code.value)}`,
    )
    cycleOptions.value = ok && data.ok === true && Array.isArray(data.options) ? data.options : []
  } catch {
    cycleOptions.value = []
  }
}

async function loadDashboard() {
  loading.value = true
  errorMessage.value = ''
  try {
    const params = new URLSearchParams({ code: code.value, mode: mode.value })
    if (value.value) params.set('value', value.value)
    // The cycle list and the dashboard do not depend on each other: run both
    // reads at once, so the page waits for one round trip instead of two.
    // loadCycleOptions never rejects (it keeps the previous empty list).
    const [, dashboardReply] = await Promise.all([
      loadCycleOptions(),
      requestJson('GET', `/api/meeting/dashboard?${params.toString()}`),
    ])
    const { ok, data } = dashboardReply
    if (!ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR_MESSAGE
      return
    }
    // The template reads these unconditionally; an answer without them is an
    // error state, not a page that throws while rendering.
    if (!data.meeting || !data.history || !Array.isArray(data.depts) || !Array.isArray(data.statuses)) {
      errorMessage.value = LOAD_ERROR_MESSAGE
      return
    }
    dash.value = data
    updatedText.value = formatUpdated(data.updated)
    const selected = drawer.dept || data.depts?.[0]?.name || ''
    if (selected) await openDept(selected)
  } catch {
    errorMessage.value = LOAD_ERROR_MESSAGE
  } finally {
    loading.value = false
  }
}

function clearReasons() {
  for (const key of Object.keys(reasons)) delete reasons[key]
}

async function selectTab(next) {
  if (code.value === next) return
  code.value = next
  mode.value = 'day'
  value.value = ''
  dash.value = null
  clearReasons()
  closeDrawer()
  closeReason()
  await loadDashboard()
  if (next === 'monthly') {
    await loadMonthlyOptions()
    await loadMonthlySummary()
  }
}

async function selectMode(next) {
  if (mode.value === next) return
  mode.value = next
  value.value = ''
  await loadDashboard()
}

async function selectCycle() {
  clearReasons()
  await loadDashboard()
}

function drawerCycleKey() {
  const currentKey = dash.value?.current?.key ?? ''
  if (currentKey) return currentKey
  const todayKey = dash.value?.todayKey ?? ''
  if (!todayKey) return ''
  return code.value === 'monthly' ? todayKey.slice(0, 7) : todayKey
}

async function openDept(deptName) {
  const cycle = drawerCycleKey()
  if (!cycle) return

  const requestId = ++deptRequestId
  drawer.open = true
  drawer.loading = true
  drawer.error = ''
  drawer.dept = deptName
  drawer.data = null

  const isStale = () => requestId !== deptRequestId || drawer.dept !== deptName

  try {
    const params = new URLSearchParams({ code: code.value, cycle, dept: deptName })
    const { ok, data } = await requestJson('GET', `/api/meeting/dashboard/dept?${params.toString()}`)
    if (isStale()) return
    if (!ok || data.ok !== true) {
      drawer.error = typeof data.message === 'string' ? data.message : DEPT_ERROR_MESSAGE
      return
    }
    drawer.data = data
  } catch {
    if (isStale()) return
    drawer.error = DEPT_ERROR_MESSAGE
  } finally {
    if (!isStale()) drawer.loading = false
  }
}

const deptTitle = ref(null)

// Below the two-column width the detail sits under every other card, so a press
// on a department has to bring it into view.
async function pickDept(deptName) {
  openDept(deptName)
  await nextTick()
  if (window.matchMedia('(min-width: 1024px)').matches) return
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  deptTitle.value?.focus({ preventScroll: true })
  deptTitle.value?.closest('.side-card')?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
}

function closeDrawer() {
  deptRequestId += 1
  drawer.open = false
  drawer.loading = false
  drawer.error = ''
  drawer.dept = ''
  drawer.data = null
}

function openReason(person) {
  pinForm.open = true
  pinForm.employeeId = person.employeeId
  pinForm.name = person.name
  pinForm.pin = ''
  pinForm.busy = false
  pinForm.error = ''
}

function closeReason() {
  if (pinForm.busy) return
  pinForm.open = false
  pinForm.employeeId = ''
  pinForm.name = ''
  pinForm.pin = ''
  pinForm.busy = false
  pinForm.error = ''
}

function sanitizePin() {
  pinForm.pin = String(pinForm.pin ?? '').replace(/\D/g, '').slice(0, 6)
}

async function submitReason() {
  if (pinForm.busy) return
  pinForm.error = ''
  if (!/^\d{6}$/.test(pinForm.pin)) {
    pinForm.error = PIN_FORMAT_MESSAGE
    return
  }
  const cycle = dash.value?.current?.key
  if (!cycle) return

  const employeeId = pinForm.employeeId
  pinForm.busy = true
  try {
    const { ok, data } = await requestJson('POST', '/api/meeting/dashboard/reason', {
      pin: pinForm.pin,
      code: code.value,
      cycle,
      employeeId,
    })
    if (!ok || data.ok !== true) {
      pinForm.error = typeof data.message === 'string' ? data.message : REASON_ERROR_MESSAGE
      return
    }
    reasons[employeeId] = { text: data.reason || NO_REASON_TEXT, status: data.status }
    pinForm.busy = false
    closeReason()
  } catch {
    pinForm.error = REASON_ERROR_MESSAGE
  } finally {
    pinForm.pin = ''
    pinForm.busy = false
    // Wrong PIN: the field was emptied, so typing starts again right there.
    await nextTick()
    document.getElementById('reason-pin')?.focus()
  }
}

async function loadMonthlyOptions() {
  try {
    const { ok, data } = await requestJson('GET', '/api/meeting/dashboard/cycles?code=monthly')
    if (!ok || data.ok !== true) return
    monthly.options = Array.isArray(data.options) ? data.options : []
    if (!monthly.month && monthly.options.length > 0) {
      const fromDashboard = dash.value?.current?.key ?? ''
      const match = monthly.options.find((option) => option.key === fromDashboard)
      monthly.month = match ? match.key : monthly.options[monthly.options.length - 1].key
    }
  } catch {
    monthly.options = []
  }
}

async function loadMonthlySummary() {
  if (!monthly.month) {
    monthly.data = null
    return
  }
  monthly.loading = true
  monthly.error = ''
  try {
    const params = new URLSearchParams({ month: monthly.month })
    const { ok, data } = await requestJson(
      'GET',
      `/api/meeting/dashboard/monthly-summary?${params.toString()}`,
    )
    if (!ok || data.ok !== true) {
      monthly.error = typeof data.message === 'string' ? data.message : LOAD_ERROR_MESSAGE
      monthly.data = null
      return
    }
    monthly.data = data
  } catch {
    monthly.error = LOAD_ERROR_MESSAGE
    monthly.data = null
  } finally {
    monthly.loading = false
  }
}

async function refresh() {
  clearReasons()
  await loadDashboard()
  if (code.value === 'monthly') await loadMonthlySummary()
}

async function selectMonth() {
  await loadMonthlySummary()
}

loadDashboard()
</script>

<template>
  <main class="page-main paper-page">
    <RouterLink to="/meeting/controller" class="back-link">
      <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      กลับหน้าหลัก
    </RouterLink>

    <div class="page-head">
      <div class="page-head-text">
        <h1 class="form-title">แดชบอร์ดการเข้าประชุม</h1>
        <p class="sub">อัปเดตล่าสุด {{ updatedText || DASH }}</p>
      </div>
      <button type="button" class="form-btn" :disabled="loading" @click="refresh">
        <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        {{ loading ? 'กำลังโหลด…' : 'รีเฟรช' }}
      </button>
    </div>

    <div class="tab-row" role="group" aria-label="เลือกประเภทการประชุม">
      <button
        v-for="tab in TABS"
        :key="tab.code"
        type="button"
        class="tab"
        :class="{ 'tab-active': code === tab.code }"
        :aria-pressed="code === tab.code"
        @click="selectTab(tab.code)"
      >
        {{ tab.label }}
      </button>
    </div>

    <p v-if="errorMessage" class="form-alert page-alert" role="alert">{{ errorMessage }}</p>

    <AppLoader v-if="loading && !dash" label="กำลังโหลดข้อมูล…" />

    <div v-else-if="dash" class="layout">
      <div class="col-main">
        <!-- Current cycle: counts, donut, quorum gauge -->
        <section class="card">
          <div class="card-head">
            <div class="card-head-left">
              <h2 class="card-title">{{ cycleHeading }}</h2>
            </div>
            <span class="period-tag">{{ dash.meeting.periodLabel }}</span>
          </div>

          <p v-if="dash.history.empty" class="empty-text">{{ NO_DATA_MESSAGE }}</p>

          <template v-else>
            <div class="metric-grid">
              <div
                v-for="label in dash.statuses"
                :key="label"
                class="metric"
              >
                <div class="metric-top">
                  <span class="metric-label">{{ label }}</span>
                  <span class="metric-icon material-symbols-outlined" :class="`tone-${toneOfStatus(label)}`" aria-hidden="true">{{ STATUS_ICON[label] ?? 'circle' }}</span>
                </div>
                <div class="metric-value-row">
                  <span class="metric-value">{{ countOf(label) }}</span>
                  <span class="metric-unit">คน</span>
                  <span class="metric-share">{{ shareOf(countOf(label), registeredCount) }}%</span>
                </div>
              </div>
            </div>

            <div class="donut-row">
              <div class="donut-card">
                <div class="donut">
                  <svg viewBox="0 0 100 100" class="donut-svg" aria-hidden="true">
                    <circle cx="50" cy="50" r="40" fill="none" stroke-width="12" class="donut-track" />
                    <circle
                      v-for="seg in donutSegments"
                      :key="seg.label"
                      cx="50"
                      cy="50"
                      r="40"
                      fill="none"
                      stroke-width="12"
                      :stroke="DONUT_COLORS[seg.tone]"
                      :stroke-dasharray="`${seg.length} ${DONUT_C}`"
                      :stroke-dashoffset="seg.offset"
                    />
                  </svg>
                  <div class="donut-center">
                    <span class="donut-num">{{ registeredCount }}</span>
                    <span class="donut-sub">ยืนยันแล้ว</span>
                  </div>
                </div>
                <div class="donut-legend">
                  <div class="legend-head">
                    <span>สัดส่วนผู้แจ้งสถานะรอบนี้</span>
                    <span>{{ registeredCount }} คน</span>
                  </div>
                  <div v-for="seg in donutSegments" :key="seg.label" class="legend-row">
                    <span class="legend-dot" :class="`fill-${seg.tone}`"></span>
                    <span class="legend-label">{{ seg.label }}</span>
                    <span class="legend-value">
                      {{ shareOf(seg.count, registeredCount) }}% <em>({{ seg.count }})</em>
                    </span>
                  </div>
                </div>
              </div>

              <div class="quorum-card">
                <div class="quorum-text">
                  <span class="quorum-title">
                    <span class="material-symbols-outlined" aria-hidden="true">verified_user</span>
                    อัตราลงทะเบียนรวม
                  </span>
                  <span class="quorum-sub">{{ registeredCount }} จากทั้งหมด {{ rosterCount }} คน</span>
                  <span class="quorum-badge" :class="{ 'is-ok': quorumOk }">
                    {{ quorumOk ? 'ครบองค์ประชุม' : 'ยังไม่ครบองค์ประชุม' }}
                  </span>
                </div>
                <div class="gauge">
                  <div class="gauge-dial">
                    <svg viewBox="0 0 80 80" class="gauge-svg" aria-hidden="true">
                      <circle cx="40" cy="40" r="32" fill="none" stroke-width="8" class="gauge-track" />
                      <circle
                        cx="40"
                        cy="40"
                        r="32"
                        fill="none"
                        stroke-width="8"
                        stroke-linecap="round"
                        class="gauge-fill"
                        :stroke-dasharray="GAUGE_C"
                        :stroke-dashoffset="gaugeOffset"
                      />
                    </svg>
                    <div class="gauge-center">
                      <span class="gauge-num">{{ registeredPct }}%</span>
                    </div>
                  </div>
                  <span class="gauge-target">เป้าหมาย &gt;{{ QUORUM_TARGET }}%</span>
                </div>
              </div>
            </div>

            <div class="summary-banner">
              <div class="summary-main">
                <span>ลงทะเบียนแล้ว {{ registeredCount }} / {{ rosterCount }} คน</span>
                <span class="summary-pct">({{ registeredPct }}% ของทั้งหมด)</span>
              </div>
              <div class="summary-pending">
                <span class="material-symbols-outlined" aria-hidden="true">pending</span>
                ยังไม่ลงทะเบียน {{ dash.today.notYet }} คน
              </div>
            </div>
          </template>
        </section>

        <!-- Department overview -->
        <section class="card">
          <div class="card-head">
            <div class="card-head-left">
              <h3 class="card-title">ภาพรวมตามแผนก</h3>
              <span class="count-tag">{{ dash.depts.length }} แผนก</span>
            </div>
            <span class="card-sub">กดแถวเพื่อดูรายละเอียด
            </span>
          </div>

          <p v-if="!dash.depts.length" class="empty-text">{{ NO_DATA_MESSAGE }}</p>

          <div v-else class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th scope="col">แผนก</th>
                  <th scope="col">ลงทะเบียน / ทั้งหมด</th>
                  <th scope="col">ยังไม่ลงทะเบียน</th>
                  <th scope="col">อัตราเข้าร่วม</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in dash.depts"
                  :key="row.name"
                  class="row-click"
                  :class="{ 'row-active': drawer.dept === row.name }"
                  @click="pickDept(row.name)"
                >
                  <td class="cell-name">
                    <!-- The row takes a tap anywhere; the button is its keyboard and screen-reader way in. -->
                    <button type="button" class="dept-btn" :aria-pressed="drawer.dept === row.name">
                      {{ row.name }}
                    </button>
                  </td>
                  <td class="cell-num" data-label="ลงทะเบียน / ทั้งหมด">
                    {{ row.registered }} / {{ row.total }}
                  </td>
                  <td data-label="ยังไม่ลงทะเบียน">
                    <span class="pill" :class="row.notYet > 0 ? 'pill-error' : 'pill-muted'">
                      {{ row.notYet }} คน
                    </span>
                  </td>
                  <td data-label="อัตราเข้าร่วม">
                    <div class="rate">
                      <span class="rate-track">
                        <span class="rate-fill" :style="{ transform: `scaleX(${rateScale(row.rate)})` }"></span>
                      </span>
                      <span class="rate-text">{{ percent(row.rate) }}</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- History -->
        <section class="card">
          <div class="card-head wrap">
            <div class="card-head-left column">
              <h3 class="card-title">ประวัติย้อนหลัง</h3>
              <span class="card-sub">แนวโน้มองค์ประกอบผู้เข้าร่วมแต่ละรอบการประชุม</span>
            </div>
            <div class="history-tools">
              <select v-model="value" class="form-control cycle-select" aria-label="เลือกรอบ" @change="selectCycle">
                <option value="">รอบล่าสุด</option>
                <option v-for="option in historyOptions" :key="option.key" :value="option.key">
                  {{ option.label }}
                </option>
              </select>
              <div class="mode-group" role="group" aria-label="มุมมองประวัติ">
                <button
                  v-for="item in MODES"
                  :key="item.key"
                  type="button"
                  class="mode-btn"
                  :class="{ 'mode-active': mode === item.key }"
                  :aria-pressed="mode === item.key"
                  @click="selectMode(item.key)"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="history-legend">
            <span v-for="(label, index) in dash.statuses" :key="label" class="legend-chip">
              <span class="legend-dot" :class="`fill-${TONES[index] ?? 'muted'}`"></span>{{ label }}
            </span>
          </div>

          <p v-if="dash.history.empty || !dash.history.cycles.length" class="empty-text">
            {{ NO_DATA_MESSAGE }}
          </p>

          <div v-else class="history-list">
            <div v-for="cycle in dash.history.cycles" :key="cycle.key" class="history-row">
              <div class="history-label">
                <span>{{ cycle.label }}</span>
                <span v-if="isCurrentCycle(cycle)" class="badge-today small">วันนี้</span>
              </div>
              <div
                class="history-track"
                role="img"
                :aria-label="segmentsOf(cycle).map((segment) => `${segment.label} ${segment.count}`).join(', ')"
              >
                <div
                  v-for="segment in segmentsOf(cycle).filter((entry) => entry.count > 0)"
                  :key="segment.key"
                  class="history-seg"
                  :class="`fill-${segment.key}`"
                  :style="{ width: segWidth(segment.count) }"
                  :title="`${segment.label} ${segment.count}`"
                >
                  {{ segment.count }}
                </div>
              </div>
              <div class="history-total">{{ cycle.total }}/{{ rosterCount }}</div>
            </div>
          </div>

          <p class="note">ประวัติจะแสดงข้อมูลหลังนำเข้าข้อมูลย้อนหลังแล้วเท่านั้น</p>
        </section>

        <!-- Monthly summary -->
        <section v-if="code === 'monthly'" class="card">
          <div class="card-head">
            <div class="card-head-left">
              <h2 class="card-title">สรุปรายเดือน</h2>
              <span v-if="monthly.data" class="count-tag">{{ monthly.data.totalMeetings }} ครั้ง</span>
            </div>
          </div>

          <label class="field">
            <span class="form-label">เดือน</span>
            <select v-model="monthly.month" class="form-control" @change="selectMonth">
              <option v-if="!monthly.options.length" value="">{{ DASH }}</option>
              <option v-for="option in monthly.options" :key="option.key" :value="option.key">
                {{ option.label }}
              </option>
            </select>
          </label>

          <p v-if="monthly.error" class="form-error" role="alert">{{ monthly.error }}</p>
          <AppLoader v-else-if="monthly.loading" label="กำลังโหลด…" />
          <p v-else-if="!monthly.data" class="empty-text">{{ NO_DATA_MESSAGE }}</p>

          <template v-else>
            <p v-if="!monthly.data.depts.length" class="empty-text">{{ NO_DATA_MESSAGE }}</p>

            <div v-else class="table-scroll">
              <table class="table table-wide">
                <thead>
                  <tr>
                    <th scope="col">แผนก</th>
                    <th v-for="label in dash.statuses" :key="label" scope="col">{{ label }}</th>
                    <th scope="col">รวม</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in monthly.data.depts" :key="row.name">
                    <td class="cell-name">{{ row.name }}</td>
                    <td
                      v-for="label in dash.statuses"
                      :key="label"
                      class="cell-num"
                      :data-label="label"
                    >
                      {{ row.counts?.[label] ?? 0 }}
                    </td>
                    <td class="cell-num" data-label="รวม">{{ row.rows }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <h3 class="sub-title">ผู้ไม่เข้าร่วมมากที่สุดต่อแผนก</h3>

            <p v-if="!topByDept.length" class="empty-text">{{ NO_DATA_MESSAGE }}</p>

            <div v-else class="table-scroll">
              <table class="table table-wide">
                <thead>
                  <tr>
                    <th scope="col">แผนก</th>
                    <th
                      v-for="status in ['not_attended', 'urgent_busy', 'leave']"
                      :key="status"
                      scope="col"
                    >
                      {{ TOP_STATUS_LABEL[status] }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="dept in topByDept" :key="dept.name">
                    <td class="cell-name">{{ dept.name }}</td>
                    <td
                      v-for="cell in dept.cells"
                      :key="cell.status"
                      class="cell-top"
                      :data-label="TOP_STATUS_LABEL[cell.status]"
                    >
                      <span class="top-name">{{ cell.name || DASH }}</span>
                      <span class="top-meta">{{ cell.count }} ครั้ง · {{ percent(cell.pct) }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>
      </div>

      <!-- Side panel: department detail (always visible once a department is selected) -->
      <aside class="col-side">
        <div v-if="drawer.dept" class="card side-card">
          <div class="side-head">
            <div class="side-title">
              <span class="material-symbols-outlined side-icon">domain</span>
              <h3 ref="deptTitle" class="card-title" tabindex="-1">{{ drawer.dept }}</h3>
            </div>
            <span v-if="drawer.data" class="count-tag">
              {{ drawer.data.total - drawer.data.notYet }} / {{ drawer.data.total }} คน
            </span>
          </div>
          <p class="card-sub">{{ drawer.data?.cycle?.label ?? dash?.current?.label ?? DASH }}</p>

          <AppLoader v-if="drawer.loading" label="กำลังโหลด…" />
          <p v-else-if="drawer.error" class="form-error" role="alert">{{ drawer.error }}</p>

          <template v-else-if="drawer.data">
            <div class="mini-grid">
              <div
                v-for="label in dash?.statuses ?? []"
                :key="label"
                class="mini"
              >
                <span class="mini-value">{{ drawer.data.counts?.[label] ?? 0 }}</span>
                <span class="mini-label">{{ SHORT_LABEL[label] ?? label }}</span>
              </div>
              <div class="mini">
                <span class="mini-value">{{ drawer.data.notYet }}</span>
                <span class="mini-label">รอลง</span>
              </div>
            </div>

            <p v-if="drawer.data.total === 0" class="empty-text">{{ EMPTY_DEPT_MESSAGE }}</p>

            <div class="people-scroll">
              <div v-for="group in peopleGroups" :key="group.status" class="group">
                <h4 class="group-title">
                  <span class="legend-dot" :class="`fill-${group.status === NOT_YET_LABEL ? 'none' : toneOfStatus(group.status)}`"></span>
                  {{ group.status }} ({{ group.people.length }})
                </h4>
                <ul class="people">
                  <li v-for="person in group.people" :key="person.employeeId" class="person">
                    <div class="person-row">
                      <div class="person-info">
                        <span class="person-name">{{ person.name }}</span>
                        <span class="person-sub">
                          {{ person.level }}
                          <template v-if="person.shift"> · {{ person.shift }}</template>
                          <template v-if="person.time"> · {{ person.time }} น.</template>
                        </span>
                      </div>
                      <button
                        v-if="REASON_STATUSES.includes(group.status)"
                        type="button"
                        class="form-btn row-btn"
                        :aria-label="`ดูเหตุผล ${person.name}`"
                        @click="openReason(person)"
                      >
                        ดูเหตุผล
                      </button>
                    </div>
                    <p v-if="reasons[person.employeeId]" class="reason-text">
                      <span class="reason-label">เหตุผล</span>
                      {{ reasons[person.employeeId].text }}
                    </p>
                  </li>
                </ul>
              </div>
            </div>
          </template>
        </div>

        <div v-else class="card side-card side-empty">
          <span class="material-symbols-outlined" aria-hidden="true">domain</span>
          <p class="empty-text">เลือกแผนกจากตารางเพื่อดูรายละเอียด</p>
        </div>
      </aside>
    </div>

    <FormDialog
      :open="pinForm.open"
      title-id="reason-title"
      title="ดูเหตุผล"
      :busy="pinForm.busy"
      @close="closeReason"
    >
      <form novalidate @submit.prevent="submitReason">
        <p class="pin-text">
          ยืนยัน PIN ของผู้ควบคุมการประชุมเพื่อดูเหตุผลของ {{ pinForm.name }}
        </p>

        <label class="form-label" for="reason-pin">PIN 6 หลัก</label>
        <input
          id="reason-pin"
          v-model="pinForm.pin"
          class="form-control pin-input"
          type="password"
          inputmode="numeric"
          maxlength="6"
          pattern="\d{6}"
          autocomplete="off"
          data-autofocus
          :aria-invalid="pinForm.error ? 'true' : undefined"
          aria-describedby="reason-error"
          @input="sanitizePin"
        />
        <p id="reason-error" class="form-error" role="alert">{{ pinForm.error }}</p>

        <div class="pin-actions">
          <button type="button" class="form-btn" :disabled="pinForm.busy" @click="closeReason">ยกเลิก</button>
          <button type="submit" class="form-btn form-btn--primary" :disabled="pinForm.busy">
            {{ pinForm.busy ? 'กำลังตรวจสอบ…' : 'ยืนยัน' }}
          </button>
        </div>
      </form>
    </FormDialog>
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

.back-link {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px 0 14px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: var(--paper-raised);
  color: var(--ink);
  font: 600 15px/1.4 'Prompt', sans-serif;
  text-decoration: none;
}

@media (hover: hover) and (pointer: fine) {
  .back-link:hover {
    background: var(--ink);
    color: var(--on-ink);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .back-link {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: flex-start;
  justify-content: space-between;
}

.page-head-text {
  min-width: 0;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.tab-row {
  display: flex;
  gap: 4px;
  width: fit-content;
  max-width: 100%;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
}

.tab {
  min-height: 44px;
  padding: 0 22px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font: 600 15px/1.3 'Prompt', sans-serif;
  cursor: pointer;
}

.tab-active {
  background: var(--ink);
  color: var(--on-ink);
}

@media (hover: hover) and (pointer: fine) {
  .tab:not(.tab-active):hover {
    background: var(--scene);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .tab {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }
}

@media (max-width: 480px) {
  .tab-row {
    width: 100%;
  }

  .tab {
    flex: 1 1 0;
    padding: 0 8px;
  }
}

.page-alert {
  margin: 0;
}

/* ---------- layout ---------- */
.layout {
  display: grid;
  grid-template-columns: minmax(0, 8fr) minmax(0, 4fr);
  gap: 16px;
  align-items: start;
}

.col-main,
.col-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.col-side {
  position: sticky;
  top: 16px;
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

.card-head-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.card-head-left.column {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.card-sub {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.count-tag,
.period-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--scene);
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.badge-today {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 13px;
  font-weight: 600;
}

.empty-text,
.note {
  margin: 0;
  color: var(--ink-muted);
  font-size: 15px;
  line-height: 1.6;
}

.note {
  margin-top: 16px;
  font-size: 14px;
}

/* ---------- status colours: one fill per status on every chart ---------- */
.fill-ok { background: #1f7a4d; color: #ffffff; }
.fill-muted { background: #c4bab6; color: var(--ink); }
.fill-warn { background: #c97f14; color: var(--ink); }
.fill-info { background: #3a6bb0; color: #ffffff; }
.fill-none { border: 2px solid var(--edge); }

.tone-ok { color: #1c6b3f; }
.tone-muted { color: var(--ink-muted); }
.tone-warn { color: #8a4b06; }
.tone-info { color: #234a80; }

.legend-dot {
  display: inline-block;
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 4px;
}

/* ---------- counts ---------- */
.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.metric,
.donut-card,
.quorum-card {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.metric {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}

.metric-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.metric-label {
  font-size: 14px;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.metric-icon {
  flex: none;
  font-size: 20px;
}

.metric-value-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
}

.metric-value {
  color: var(--ink);
  font: 600 30px/1.1 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
}

.metric-unit,
.metric-share {
  font-size: 14px;
  color: var(--ink-muted);
}

.metric-share {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

/* ---------- donut + quorum ---------- */
.donut-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 12px;
}

.donut-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 20px;
}

.donut {
  position: relative;
  flex: none;
  width: 132px;
  height: 132px;
}

.donut-svg,
.gauge-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.donut-track,
.gauge-track {
  stroke: #e2d9d5;
}

.donut-center,
.gauge-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.donut-num {
  color: var(--ink);
  font: 600 26px/1.1 'IBM Plex Sans', sans-serif;
}

.donut-sub {
  font-size: 13px;
  color: var(--ink-muted);
}

.donut-legend {
  display: flex;
  flex: 1 1 220px;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.legend-head,
.legend-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--ink);
}

.legend-head {
  justify-content: space-between;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--line);
  font-weight: 600;
}

.legend-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.legend-value {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.legend-value em {
  color: var(--ink-muted);
  font-style: normal;
  font-weight: 400;
}

.quorum-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.quorum-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.quorum-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}

.quorum-sub {
  font-size: 14px;
  color: var(--ink-muted);
}

.quorum-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: #fff2df;
  color: #8a4b06;
  font-size: 13px;
  font-weight: 600;
}

.quorum-badge.is-ok {
  background: #e6f4ec;
  color: #1c6b3f;
}

.gauge {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.gauge-dial {
  position: relative;
  width: 92px;
  height: 92px;
}

.gauge-fill {
  stroke: var(--ink);
}

.gauge-num {
  color: var(--ink);
  font: 600 17px/1.1 'IBM Plex Sans', sans-serif;
}

.gauge-target {
  font-size: 13px;
  color: var(--ink-muted);
}

.summary-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--scene);
  color: var(--ink);
  font-size: 15px;
}

.summary-main {
  display: flex;
  flex-wrap: wrap;
  gap: 0 6px;
  font-weight: 600;
}

.summary-pct {
  font-weight: 400;
}

.summary-pending {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.table-scroll {
  overflow-x: auto;
  border-radius: 14px;
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.table th,
.table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-align: left;
  vertical-align: top;
}

.table th {
  background: var(--ink);
  color: var(--on-ink);
  font-weight: 600;
  white-space: nowrap;
}

.table td {
  vertical-align: middle;
}

.table-wide {
  min-width: 620px;
}

.row-click {
  cursor: pointer;
}

.row-active td {
  background: var(--scene);
}

.cell-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dept-btn {
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  text-decoration: underline;
  text-decoration-color: var(--edge);
  text-underline-offset: 4px;
  cursor: pointer;
}

.cell-num {
  font-variant-numeric: tabular-nums;
}

.pill {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.pill-error { background: #fff2df; color: #8a4b06; }
.pill-muted { background: #f1f1f1; color: #5f5f5f; }

.rate {
  display: flex;
  align-items: center;
  gap: 10px;
}

.rate-track {
  flex: 1;
  min-width: 48px;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: #e2d9d5;
}

.rate-fill {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: var(--ink);
  /* scaleX, not width: the bar fills to its value with no layout per frame. */
  transform-origin: left center;
}

.rate-text {
  min-width: 48px;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.top-name,
.top-meta {
  display: block;
  overflow-wrap: anywhere;
}

.top-name {
  font-weight: 600;
}

.top-meta {
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.sub-title {
  margin: 24px 0 12px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.field {
  display: block;
  max-width: 320px;
  margin-bottom: 16px;
}

/* ---------- history ---------- */
.history-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.cycle-select {
  width: auto;
  max-width: 100%;
}

.mode-group {
  display: inline-flex;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 999px;
}

.mode-btn {
  min-width: 48px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font: 600 14px/1.3 'Prompt', sans-serif;
  cursor: pointer;
}

.mode-active {
  background: var(--ink);
  color: var(--on-ink);
}

.history-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-bottom: 16px;
}

.legend-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: var(--ink);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.history-row {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr) 60px;
  align-items: center;
  gap: 12px;
}

.history-label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.4;
}

.history-track {
  display: flex;
  gap: 2px;
  height: 28px;
  overflow: hidden;
  border-radius: 6px;
  background: #e9e1dd;
}

.history-seg {
  display: grid;
  place-items: center;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.history-total {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

/* ---------- side panel ---------- */
.side-card {
  scroll-margin-top: 12px;
}

.side-empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  color: var(--ink-muted);
  text-align: center;
}

.side-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.side-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.mini-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(76px, 1fr));
  gap: 8px;
  margin: 16px 0;
}

.mini {
  display: grid;
  gap: 2px;
  padding: 10px 4px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper-raised);
  text-align: center;
}

.mini-value {
  color: var(--ink);
  font: 600 20px/1.2 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
}

.mini-label {
  font-size: 13px;
  color: var(--ink-muted);
}

.people-scroll {
  display: flex;
  flex-direction: column;
  gap: 16px;
  /* The sticky card has to fit a laptop window: 340px is its head, counts and margins. */
  max-height: clamp(200px, calc(100dvh - 340px), 520px);
  overflow-y: auto;
}

.group-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 4px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}

.people {
  margin: 0;
  padding: 0;
  list-style: none;
}

.person {
  padding: 10px 0;
  border-top: 1px solid var(--line);
}

.person-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.person-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.person-name {
  color: var(--ink);
  font-size: 15px;
}

.person-sub {
  color: var(--ink-muted);
  font-size: 14px;
}

.row-btn {
  min-height: 44px;
  padding: 0 16px;
  font-size: 14px;
}

.reason-text {
  margin: 8px 0 0;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--scene);
  color: var(--ink);
  font-size: 15px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.reason-label {
  margin-right: 6px;
  font-weight: 600;
}

/* ---------- PIN dialog ---------- */
.pin-text {
  margin: 0 0 16px;
  color: var(--ink-body);
  font-size: 15px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.pin-input {
  letter-spacing: 0.2em;
}

.pin-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 20px;
}

@media (hover: hover) and (pointer: fine) {
  .row-click:hover td,
  .mode-btn:not(.mode-active):hover {
    background: var(--scene);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .mode-btn {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }

  .row-click td {
    transition: background-color var(--motion-release) ease;
  }

  .rate-fill {
    transition: transform var(--motion-route) var(--motion-ease);
  }
}

/* ---------- responsive ---------- */
@media (max-width: 1023px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .col-side {
    position: static;
  }

  .people-scroll {
    max-height: none;
  }
}

/* Phones: each row becomes a labelled card. */
@media (max-width: 720px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .table-wide {
    min-width: 0;
  }

  .table thead {
    display: none;
  }

  .table,
  .table tbody,
  .table tr {
    display: block;
  }

  .table tr {
    margin-bottom: 12px;
    padding: 10px 14px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--paper-raised);
  }

  .table tr.row-active {
    border-color: var(--ink);
    background: var(--scene);
  }

  .row-active td {
    background: transparent;
  }

  .table td {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
    align-items: center;
    padding: 4px 0;
    border-bottom: 0;
  }

  .table td::before {
    content: attr(data-label);
    color: var(--ink-muted);
    font-size: 14px;
  }

  .table td > .pill {
    justify-self: start;
  }

  .table td.cell-name {
    display: block;
    font-size: 16px;
  }

  .table td.cell-name::before {
    content: none;
  }

  .history-row {
    grid-template-columns: minmax(0, 1fr) 60px;
    gap: 6px 12px;
  }

  .history-track {
    grid-column: 1 / -1;
    order: 3;
  }
}

@media (max-width: 480px) {
  .donut-card {
    justify-content: center;
  }

  .pin-actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
