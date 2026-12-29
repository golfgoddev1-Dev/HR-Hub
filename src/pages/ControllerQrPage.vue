<script setup>
import AppLoader from '../components/AppLoader.vue'
import FormDialog from '../components/FormDialog.vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import QRCode from 'qrcode'

const route = useRoute()
const router = useRouter()

const TABS = [
  { code: 'sup', label: 'ประชุมหัวหน้างาน' },
  { code: 'monthly', label: 'ประชุม Monthly' },
]
const THAI_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
const LOAD_ERROR_MESSAGE = 'ไม่สามารถโหลดข้อมูลการประชุมได้ กรุณาลองใหม่'

const types = ref([])
const loading = ref(true)
const loadError = ref('')
const qrDataUrl = ref('')
const qrError = ref('')
const copyNotice = ref('')
const copyError = ref('')
const confirmOpen = ref(false)
const rotateBusy = ref(false)
const rotateError = ref('')
const windowOpenTime = ref('')
const windowCutoffTime = ref('')
const windowError = ref('')
const windowNotice = ref('')
const windowBusy = ref(false)
const monthlySessions = ref([])
const monthlyLoading = ref(true)
const monthlyError = ref('')
const monthlyLoadError = ref('')
const monthlyNotice = ref('')
const monthlySaving = ref(false)
const monthlyDate = ref(todayInBangkok())
const monthlyOpenTime = ref('')
const monthlyCutoffTime = ref('')

const activeCode = computed(() => (route.query.type === 'monthly' ? 'monthly' : 'sup'))
function selectType(value) {
  if (value === activeCode.value) return
  router.replace({ query: { ...route.query, type: value } })
}
const selectedType = computed(() => types.value.find((type) => type.code === activeCode.value) ?? null)
const weekdayText = computed(() => {
  const day = selectedType.value?.weekday
  if (typeof day !== 'number' || day < 0 || day > 6) return 'ไม่ระบุ'
  return `วัน${THAI_DAYS[day]}`
})

if (route.query.type !== 'sup' && route.query.type !== 'monthly') {
  router.replace({ query: { ...route.query, type: 'sup' } })
}

async function sendJson(method, url, body) {
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data = {}
  try {
    data = await response.json()
  } catch {
    data = {}
  }
  return { status: response.status, data }
}

async function renderQr() {
  const url = selectedType.value?.registerUrl
  qrError.value = ''
  if (!url) {
    qrDataUrl.value = ''
    return
  }
  try {
    qrDataUrl.value = await QRCode.toDataURL(url, { width: 240, margin: 2 })
  } catch {
    qrDataUrl.value = ''
    qrError.value = 'ไม่สามารถสร้าง QR ได้ กรุณาลองใหม่'
  }
}

async function loadTypes() {
  loading.value = true
  loadError.value = ''
  try {
    const response = await fetch('/api/meeting/types', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    let data = {}
    try {
      data = await response.json()
    } catch {
      data = {}
    }
    if (!response.ok || data.ok !== true) {
      loadError.value = typeof data.message === 'string' ? data.message : LOAD_ERROR_MESSAGE
      return
    }
    types.value = Array.isArray(data.types) ? data.types : []
  } catch {
    loadError.value = LOAD_ERROR_MESSAGE
  } finally {
    loading.value = false
  }
}

function downloadQr() {
  if (!qrDataUrl.value) return
  const link = document.createElement('a')
  link.href = qrDataUrl.value
  link.download = `meeting-qr-${activeCode.value}.png`
  document.body.appendChild(link)
  link.click()
  link.remove()
}

async function copyLink() {
  const url = selectedType.value?.registerUrl
  if (!url) return
  copyNotice.value = ''
  copyError.value = ''
  try {
    await navigator.clipboard.writeText(url)
    copyNotice.value = 'คัดลอกลิงก์แล้ว'
  } catch {
    copyError.value = 'คัดลอกลิงก์ไม่สำเร็จ กรุณาลองใหม่'
  }
}

function openRotateDialog() {
  rotateError.value = ''
  confirmOpen.value = true
}

async function confirmRotate() {
  if (rotateBusy.value) return
  rotateBusy.value = true
  rotateError.value = ''
  copyNotice.value = ''
  copyError.value = ''
  try {
    const { status, data } = await sendJson('POST', '/api/meeting/qr/rotate', {
      code: activeCode.value,
    })
    if (status === 200 && data.ok === true) {
      const target = types.value.find((type) => type.code === activeCode.value)
      if (target) target.registerUrl = data.registerUrl
      confirmOpen.value = false
      copyNotice.value = 'สร้าง QR ใหม่แล้ว QR เดิมใช้ไม่ได้แล้ว'
      return
    }
    rotateError.value = typeof data.message === 'string'
      ? data.message
      : 'ไม่สามารถสร้าง QR ใหม่ได้ กรุณาลองใหม่'
  } catch {
    rotateError.value = 'ไม่สามารถสร้าง QR ใหม่ได้ กรุณาลองใหม่'
  } finally {
    rotateBusy.value = false
  }
}

async function saveWindow() {
  if (windowBusy.value || activeCode.value !== 'sup') return
  windowBusy.value = true
  windowError.value = ''
  windowNotice.value = ''
  try {
    const { status, data } = await sendJson('PUT', '/api/meeting/window', {
      openTime: windowOpenTime.value,
      cutoffTime: windowCutoffTime.value,
    })
    if (status === 200 && data.ok === true) {
      const target = types.value.find((type) => type.code === 'sup')
      if (target) {
        target.openTime = windowOpenTime.value
        target.cutoffTime = windowCutoffTime.value
      }
      windowNotice.value = 'บันทึกเวลาแล้ว'
      return
    }
    windowError.value = typeof data.message === 'string'
      ? data.message
      : 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'
  } catch {
    windowError.value = 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'
  } finally {
    windowBusy.value = false
  }
}

function todayInBangkok() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function formatThaiDate(value) {
  const parsed = new Date(`${value}T00:00:00+07:00`)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed)
}

function formatCycleWindow(session) {
  const open = session?.openTime ?? '--:--'
  const cutoff = session?.cutoffTime ?? '--:--'
  return `${open}–${cutoff} น.`
}

async function loadMonthlySessions() {
  monthlyLoading.value = true
  monthlyLoadError.value = ''
  try {
    const response = await fetch('/api/meeting/monthly-session', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    let data = {}
    try {
      data = await response.json()
    } catch {
      data = {}
    }
    if (!response.ok || data.ok !== true) {
      monthlyLoadError.value = 'ไม่สามารถโหลดรอบประชุมได้ กรุณาลองใหม่'
      return
    }
    monthlySessions.value = Array.isArray(data.sessions) ? data.sessions : []
  } catch {
    monthlyLoadError.value = 'ไม่สามารถโหลดรอบประชุมได้ กรุณาลองใหม่'
  } finally {
    monthlyLoading.value = false
  }
}

async function saveMonthlySession() {
  if (monthlySaving.value) return
  monthlySaving.value = true
  monthlyError.value = ''
  monthlyNotice.value = ''
  try {
    const response = await fetch('/api/meeting/monthly-session', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sessionDate: monthlyDate.value,
        openTime: monthlyOpenTime.value,
        cutoffTime: monthlyCutoffTime.value,
      }),
    })
    let data = {}
    try {
      data = await response.json()
    } catch {
      data = {}
    }
    if (!response.ok || data.ok !== true) {
      monthlyError.value = typeof data.message === 'string'
        ? data.message
        : 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'
      return
    }
    monthlyNotice.value = 'บันทึกรอบแล้ว'
    await loadMonthlySessions()
  } catch {
    monthlyError.value = 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'
  } finally {
    monthlySaving.value = false
  }
}

watch(selectedType, (type) => {
  windowOpenTime.value = type?.openTime ?? ''
  windowCutoffTime.value = type?.cutoffTime ?? ''
  windowError.value = ''
  windowNotice.value = ''
  copyNotice.value = ''
  copyError.value = ''
  renderQr()
}, { immediate: true })

watch(() => selectedType.value?.registerUrl, renderQr)

watch([windowOpenTime, windowCutoffTime], () => {
  windowError.value = ''
  windowNotice.value = ''
})

loadTypes()
loadMonthlySessions()
</script>

<template>
  <main class="page-main paper-page">
    <RouterLink to="/meeting/controller" class="back-link">
      <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      กลับหน้าหลัก
    </RouterLink>

    <div class="page-head">
      <h1 class="form-title">QR ลงทะเบียนเข้าประชุม</h1>
      <p class="sub">สร้างและหมุน QR สำหรับผู้เข้าประชุม พร้อมกำหนดช่วงเวลาเปิดรับของรอบประชุม</p>
    </div>

    <div class="tab-row" role="group" aria-label="เลือกประเภทการประชุม">
      <button
        v-for="tab in TABS"
        :key="tab.code"
        type="button"
        class="tab"
        :class="{ 'tab-active': activeCode === tab.code }"
        :aria-pressed="activeCode === tab.code"
        @click="selectType(tab.code)"
      >
        {{ tab.label }}
      </button>
    </div>

    <div v-if="loadError" class="load-error">
      <p class="form-alert" role="alert">{{ loadError }}</p>
      <button type="button" class="form-btn" :disabled="loading" @click="loadTypes">ลองใหม่</button>
    </div>

    <div class="panels">
      <section class="card">
        <AppLoader v-if="loading" label="กำลังโหลดข้อมูล…" />

        <p v-else-if="!selectedType" class="empty-text">ไม่พบข้อมูลการประชุมสำหรับรอบนี้</p>

        <template v-else>
          <div class="card-head">
            <div class="card-head-text">
              <h2 class="card-title">{{ selectedType.name }}</h2>
              <p class="form-hint">ให้ผู้เข้าประชุมสแกน QR นี้เพื่อลงทะเบียน</p>
            </div>
            <span class="live-tag">ใช้ได้ต่อเนื่อง</span>
          </div>

          <!-- Plain white and unanimated: the code has to scan from a projector. -->
          <div class="qr-box">
            <img
              v-if="qrDataUrl"
              :src="qrDataUrl"
              class="qr-image"
              width="240"
              height="240"
              alt="QR ลงทะเบียนเข้าประชุม"
            />
            <p v-else-if="!qrError" class="empty-text">กำลังสร้าง QR…</p>
            <p v-else class="form-error" role="alert">{{ qrError }}</p>
          </div>

          <div class="qr-actions">
            <button
              type="button"
              class="form-btn form-btn--primary"
              :disabled="!qrDataUrl"
              @click="downloadQr"
            >
              ดาวน์โหลด QR (PNG)
            </button>
            <button type="button" class="form-btn" @click="copyLink">คัดลอกลิงก์</button>
            <button type="button" class="form-btn form-btn--danger" @click="openRotateDialog">
              สร้าง QR ใหม่
            </button>
          </div>

          <p v-if="copyError" class="form-error" role="alert">{{ copyError }}</p>
          <p v-else-if="copyNotice" class="notice" role="status">{{ copyNotice }}</p>
        </template>
      </section>

      <section class="card">
        <h2 class="card-title window-title">ช่วงเวลาเปิดรับลงทะเบียน</h2>

        <AppLoader v-if="loading" />

        <form
          v-else-if="selectedType && selectedType.code === 'sup'"
          novalidate
          @submit.prevent="saveWindow"
        >
          <p class="day-line">วันประชุม: {{ weekdayText }}</p>

          <div class="time-grid">
            <div class="field">
              <label class="form-label" for="window-open">เวลาเปิดรับ</label>
              <input id="window-open" v-model="windowOpenTime" class="form-control" type="time" step="60" />
            </div>
            <div class="field">
              <label class="form-label" for="window-cutoff">เวลาปิดรับ</label>
              <input id="window-cutoff" v-model="windowCutoffTime" class="form-control" type="time" step="60" />
            </div>
          </div>

          <p v-if="windowError" class="form-alert" role="alert">{{ windowError }}</p>
          <p v-else-if="windowNotice" class="notice form-notice" role="status">{{ windowNotice }}</p>

          <button type="submit" class="form-btn form-btn--primary" :disabled="windowBusy">
            {{ windowBusy ? 'กำลังบันทึก…' : 'บันทึกเวลา' }}
          </button>
        </form>

        <p v-else-if="selectedType" class="empty-text">กำหนดรายรอบในหน้า ประชุม Monthly</p>
        <p v-else class="empty-text">ไม่พบข้อมูลการประชุมสำหรับรอบนี้</p>
      </section>
    </div>

    <section v-if="activeCode === 'monthly'" class="card">
      <div class="card-head">
        <div class="card-head-text">
          <h2 class="card-title">รอบประชุม Monthly</h2>
          <p class="form-hint">กำหนดวันและช่วงเวลาเปิดรับลงทะเบียนของแต่ละรอบ</p>
        </div>
      </div>

      <AppLoader v-if="monthlyLoading && !monthlySessions.length" />

      <div v-else-if="monthlyLoadError" class="load-error">
        <p class="form-alert" role="alert">{{ monthlyLoadError }}</p>
        <button type="button" class="form-btn" @click="loadMonthlySessions">ลองใหม่</button>
      </div>

      <ul v-else-if="monthlySessions.length" class="cycle-list">
        <li v-for="session in monthlySessions" :key="session.id" class="cycle-row">
          <span class="cycle-date">{{ formatThaiDate(session.sessionDate) }}</span>
          <span class="cycle-time">{{ formatCycleWindow(session) }}</span>
        </li>
      </ul>

      <p v-else class="empty-text">ยังไม่มีรอบประชุมที่กำหนดไว้</p>

      <form class="cycle-form" novalidate @submit.prevent="saveMonthlySession">
        <div class="cycle-fields">
            <div class="field">
              <label class="form-label" for="monthly-date">วันที่ประชุม</label>
              <input id="monthly-date" v-model="monthlyDate" class="form-control" type="date" />
            </div>
            <div class="field">
              <label class="form-label" for="monthly-open">เวลาเปิดรับ</label>
              <input id="monthly-open" v-model="monthlyOpenTime" class="form-control" type="time" step="60" />
            </div>
            <div class="field">
              <label class="form-label" for="monthly-cutoff">เวลาปิดรับ</label>
              <input id="monthly-cutoff" v-model="monthlyCutoffTime" class="form-control" type="time" step="60" />
            </div>
        </div>

        <p v-if="monthlyError" class="form-alert" role="alert">{{ monthlyError }}</p>
        <p v-else-if="monthlyNotice" class="notice form-notice" role="status">{{ monthlyNotice }}</p>

        <button type="submit" class="form-btn form-btn--primary" :disabled="monthlySaving">
          {{ monthlySaving ? 'กำลังบันทึก…' : 'บันทึกรอบ' }}
        </button>
      </form>
    </section>

    <FormDialog
      :open="confirmOpen"
      title-id="rotate-title"
      title="สร้าง QR ใหม่"
      :busy="rotateBusy"
      @close="confirmOpen = false"
    >
      <p class="dialog-text">
        QR เดิมจะใช้ไม่ได้ทันที ต้องแจกจ่าย QR ใหม่ให้ผู้เข้าประชุม ยืนยันหรือไม่
      </p>
      <p v-if="rotateError" class="form-alert" role="alert">{{ rotateError }}</p>
      <div class="dialog-actions">
        <button type="button" class="form-btn" data-autofocus :disabled="rotateBusy" @click="confirmOpen = false">
          ยกเลิก
        </button>
        <button type="button" class="form-btn form-btn--danger" :disabled="rotateBusy" @click="confirmRotate">
          {{ rotateBusy ? 'กำลังสร้าง…' : 'ยืนยัน' }}
        </button>
      </div>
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

.load-error .form-alert {
  margin-bottom: 12px;
}

.panels {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 16px;
  align-items: start;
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

.card-head-text {
  min-width: 0;
}

.live-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 14px;
  font-weight: 600;
}

.qr-box {
  display: grid;
  place-items: center;
  min-height: 280px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: #ffffff;
}

.qr-image {
  display: block;
  width: 240px;
  max-width: 100%;
  height: auto;
  aspect-ratio: 1 / 1;
}

.qr-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
}

.notice {
  margin: 0;
  padding: 12px 16px;
  border: 1px solid #1c6b3f;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  line-height: 1.6;
}

.qr-actions + .notice {
  margin-top: 16px;
}

.form-notice {
  margin-bottom: 16px;
}

.window-title {
  margin-bottom: 16px;
}

.day-line {
  margin: 0 0 16px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
}

.time-grid,
.cycle-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 16px;
  margin-bottom: 20px;
}

.field {
  min-width: 0;
}

.cycle-list {
  display: flex;
  flex-direction: column;
  max-height: 260px;
  margin: 0;
  padding: 0 14px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
  list-style: none;
}

.cycle-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  padding: 12px 0;
}

.cycle-row + .cycle-row {
  border-top: 1px solid var(--line);
}

.cycle-date {
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.cycle-time {
  font-size: 15px;
  color: var(--ink-body);
  font-variant-numeric: tabular-nums;
}

.cycle-form {
  margin-top: 20px;
}

.empty-text {
  margin: 0;
  color: var(--ink-muted);
  font-size: 15px;
  line-height: 1.6;
}

@media (max-width: 1023px) {
  .panels {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 480px) {
  .qr-actions .form-btn,
  form > .form-btn {
    width: 100%;
  }
}
</style>
