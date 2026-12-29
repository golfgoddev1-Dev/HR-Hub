<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

// IBM Plex Sans Thai and IBM Plex Sans are supplied by the global Google
// Fonts link in index.html, the same source every other page uses.

const LINK_ERROR_MESSAGE = 'ลิงก์ไม่ถูกต้อง กรุณาสแกน QR ใหม่อีกครั้ง'
const LOAD_ERROR_MESSAGE = 'โหลดข้อมูลการลงทะเบียนไม่สำเร็จ กรุณาลองใหม่'
const SERVER_ERROR_MESSAGE = 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
const REASON_MAX_LENGTH = 200
// Outside the 'hrhub.' prefix on purpose: logging out must not reset the phone's id.
const DEVICE_ID_KEY = 'hr_meeting_device'

const STATUS_COLORS = {
  'เข้าร่วมประชุม': 'success',
  'ไม่เข้าร่วม': 'grey',
  'ติดงานด่วน': 'orange',
  'ลาประชุม': 'blue',
}

const route = useRoute()

const context = ref(null)
const loading = ref(true)
const loadError = ref('')
const dialogOpen = ref(false)
const submitting = ref(false)
const submitError = ref('')
const receipt = ref(null)
const duplicate = ref(null)

const selectedEmployeeId = ref(null)
const statusCode = ref('')
const shift = ref('')
const reason = ref('')

const token = computed(() => (typeof route.query.t === 'string' ? route.query.t : ''))
const state = computed(() => context.value?.state ?? '')
const employees = computed(() => context.value?.employees ?? [])
const statuses = computed(() => context.value?.statuses ?? [])
const shifts = computed(() => context.value?.shifts ?? [])
const reasonStatuses = computed(() => context.value?.reasonStatuses ?? [])
const leaveStatus = computed(() => context.value?.leaveStatus ?? 'ลาประชุม')
const selectedEmployee = computed(() => employees.value.find((item) => item.employeeId === selectedEmployeeId.value) ?? null)
const selectedRegistered = computed(() => selectedEmployee.value?.registered === true)
const needsShift = computed(() => statusCode.value === leaveStatus.value)
const needsReason = computed(() => reasonStatuses.value.includes(statusCode.value))
const reasonHint = computed(() => (needsReason.value ? '(จำเป็นต้องระบุเหตุผล)' : '(กรณีไม่สะดวกเข้าร่วม)'))
const windowText = computed(() => {
  const open = context.value?.openTime
  const cutoff = context.value?.cutoffTime
  if (!open || !cutoff) return ''
  return `เปิดรับ ${open}–${cutoff} น.`
})
const windowLine = computed(() => {
  const open = context.value?.openTime
  const cutoff = context.value?.cutoffTime
  if (!open || !cutoff) return 'ยังไม่กำหนดเวลา'
  return `${formatThaiDate(todayInBangkok())} · ${open}–${cutoff} น.`
})
const stateTitle = computed(() => {
  if (state.value === 'before') return 'ยังไม่เปิดลงทะเบียน'
  if (state.value === 'after') return 'หมดเวลาลงทะเบียน'
  return 'ยังไม่พบรอบประชุม'
})
const canSubmit = computed(() => {
  if (submitting.value) return false
  if (!selectedEmployeeId.value || !statusCode.value) return false
  if (selectedRegistered.value) return false
  if (needsShift.value && !shifts.value.includes(shift.value)) return false
  const reasonLength = reason.value.trim().length
  if (needsReason.value && (reasonLength < 1 || reasonLength > REASON_MAX_LENGTH)) return false
  return true
})

// The option stays readable and selectable on purpose: a disabled Vuetify item
// drops its own text to 38% opacity, which is exactly the sentence the person
// needs to read. Choosing them shows why the form cannot be sent instead.
function employeeItemProps(employee) {
  if (!employee?.registered) return {}
  return { subtitle: `ลงทะเบียนแล้ว · ${employee.registeredStatus ?? 'ไม่ทราบสถานะ'}` }
}

// A random id this browser keeps, so the controller can see one phone
// registering several people. It never blocks a submit: blocked storage or a
// missing crypto API just sends null.
function deviceId() {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY)
    if (saved) return saved
    const created = crypto.randomUUID()
    localStorage.setItem(DEVICE_ID_KEY, created)
    return created
  } catch {
    return null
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

async function loadContext() {
  loading.value = true
  loadError.value = ''

  if (!token.value) {
    loadError.value = LINK_ERROR_MESSAGE
    loading.value = false
    return
  }

  try {
    const response = await fetch(`/api/register/context?t=${encodeURIComponent(token.value)}`, {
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
      loadError.value = typeof data.message === 'string' ? data.message : LINK_ERROR_MESSAGE
      return
    }
    context.value = data
    if (data.state !== 'open') dialogOpen.value = true
  } catch {
    loadError.value = LOAD_ERROR_MESSAGE
  } finally {
    loading.value = false
  }
}

async function submitRegistration() {
  if (!canSubmit.value) return
  submitting.value = true
  submitError.value = ''
  duplicate.value = null
  try {
    const response = await fetch('/api/register/submit', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        t: token.value,
        employeeId: selectedEmployeeId.value,
        statusCode: statusCode.value,
        shift: needsShift.value ? shift.value : null,
        reason: needsReason.value ? reason.value.trim() : null,
        deviceId: deviceId(),
      }),
    })
    let data = {}
    try {
      data = await response.json()
    } catch {
      data = {}
    }
    if (response.status === 409 && data.existing) {
      duplicate.value = data.existing
      return
    }
    if (response.status === 403 || response.status === 409) {
      submitError.value = typeof data.message === 'string' ? data.message : SERVER_ERROR_MESSAGE
      return
    }
    if (!response.ok || data.ok !== true) {
      submitError.value = typeof data.message === 'string' ? data.message : SERVER_ERROR_MESSAGE
      return
    }
    receipt.value = data.summary
  } catch {
    submitError.value = SERVER_ERROR_MESSAGE
  } finally {
    submitting.value = false
  }
}

watch(statusCode, (value) => {
  if (value !== leaveStatus.value) shift.value = ''
  if (!reasonStatuses.value.includes(value)) reason.value = ''
})

onMounted(() => {
  loadContext()
})
</script>

<template>
  <div class="page">
    <main class="shell">
      <header class="brand">
        <div class="brand-mark" aria-hidden="true">HR</div>
        <div class="brand-copy">
          <span class="brand-label">ลงทะเบียนเข้าประชุม</span>
          <span class="brand-sub">แบบฟอร์มสำหรับพนักงาน</span>
        </div>
      </header>

      <section v-if="loading" class="card state-card" aria-live="polite">
        <AppLoader label="กำลังโหลดข้อมูล…" />
      </section>

      <section v-else-if="loadError" class="card state-card" role="alert">
        <div class="state-icon state-icon--error">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        </div>
        <h1 class="card-title">ไม่สามารถเปิดแบบฟอร์มได้</h1>
        <p class="card-text">{{ loadError }}</p>
      </section>

      <template v-else>
        <section class="meeting-card">
          <p class="meeting-eyebrow">รอบประชุม</p>
          <h1 class="meeting-name">{{ context?.meetingName }}</h1>
          <div class="meeting-meta">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            <span class="meeting-meta__label">วัน-เวลาลงทะเบียน</span>
            <span class="meeting-meta__value">{{ windowLine }}</span>
          </div>
        </section>

        <transition name="fade-slide" mode="out-in">
          <section v-if="receipt" key="receipt-section" class="card receipt-card">
            <div class="receipt-badge" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </div>
            <h2 class="card-title card-title--center">ลงทะเบียนเรียบร้อย</h2>
            <dl class="receipt-list">
              <div class="receipt-row">
                <dt>ชื่อ-นามสกุล</dt>
                <dd>{{ receipt.name }}</dd>
              </div>
              <div class="receipt-row">
                <dt>แผนก</dt>
                <dd>{{ receipt.dept }}</dd>
              </div>
              <div class="receipt-row">
                <dt>ตำแหน่ง</dt>
                <dd>{{ receipt.level }}</dd>
              </div>
              <div class="receipt-row">
                <dt>สถานะ</dt>
                <dd class="receipt-status">{{ receipt.status }}</dd>
              </div>
              <div v-if="receipt.shift" class="receipt-row">
                <dt>กะที่ลา</dt>
                <dd>{{ receipt.shift }}</dd>
              </div>
              <div class="receipt-row">
                <dt>รอบประชุม</dt>
                <dd>{{ receipt.meetingName }}</dd>
              </div>
              <div class="receipt-row">
                <dt>บันทึกเมื่อ</dt>
                <dd>{{ receipt.savedAt }}</dd>
              </div>
            </dl>
            <p class="receipt-note">สามารถปิดหน้านี้ได้ทันที</p>
          </section>

          <section v-else-if="duplicate" key="duplicate-section" class="card duplicate-card">
            <div class="state-icon state-icon--warning" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <h2 class="card-title card-title--center">คนนี้ลงทะเบียนแล้ว</h2>
            <p class="card-text duplicate-lead">
              {{ duplicate.name }} มีรายชื่ออยู่แล้วสำหรับรอบประชุมนี้
            </p>
            <dl class="receipt-list">
              <div class="receipt-row">
                <dt>สถานะที่บันทึกไว้</dt>
                <dd class="receipt-status">{{ duplicate.status }}</dd>
              </div>
              <div v-if="duplicate.savedAt" class="receipt-row">
                <dt>บันทึกเมื่อ</dt>
                <dd>{{ duplicate.savedAt }}</dd>
              </div>
              <div class="receipt-row">
                <dt>รอบประชุม</dt>
                <dd>{{ context?.meetingName }}</dd>
              </div>
            </dl>
            <button type="button" class="submit-btn duplicate-btn" @click="duplicate = null">
              ลงทะเบียนคนอื่นต่อ
            </button>
          </section>

          <section v-else-if="state === 'open'" key="form-section" class="card form-card">
            <div class="field">
              <label class="field-label" for="employee">รายชื่อของคุณ</label>
              <v-select
                id="employee"
                v-model="selectedEmployeeId"
                class="register-select"
                :items="employees"
                item-title="fullName"
                item-value="employeeId"
                :item-props="employeeItemProps"
                placeholder="พิมพ์ชื่อเพื่อค้นหา"
                variant="outlined"
                density="comfortable"
                hide-details
                no-data-text="ไม่พบรายชื่อ"
              />
              <p class="field-hint">เลือกชื่อของท่านจากรายการ</p>
            </div>

            <div v-if="selectedEmployee" class="readout">
              <div class="readout-item">
                <span class="readout-label">แผนก</span>
                <span class="readout-value">{{ selectedEmployee.departmentName }}</span>
              </div>
              <div class="readout-item">
                <span class="readout-label">ตำแหน่ง</span>
                <span class="readout-value">{{ selectedEmployee.positionName }}</span>
              </div>
            </div>

            <p v-if="selectedRegistered" class="registered-note" role="status">
              {{ selectedEmployee.fullName }} ลงทะเบียนแล้ว
              ({{ selectedEmployee.registeredStatus ?? 'ไม่ทราบสถานะ' }}) — เลือกชื่ออื่น
              หรือให้ผู้ควบคุมการประชุมตรวจสอบ
            </p>

            <fieldset class="field fieldset">
              <legend class="field-label">สถานะการเข้าร่วม</legend>
              <div class="status-list">
                <label
                  v-for="status in statuses"
                  :key="status"
                  class="status-card"
                  :class="{ 'status-card--active': statusCode === status }"
                >
                  <input
                    v-model="statusCode"
                    class="status-input"
                    type="radio"
                    name="attendance-status"
                    :value="status"
                  />
                  <span class="status-radio" aria-hidden="true"></span>
                  <span class="status-text">
                    <span
                      class="status-dot"
                      :class="`status-dot--${STATUS_COLORS[status] ?? 'grey'}`"
                      aria-hidden="true"
                    ></span>
                    {{ status }}
                  </span>
                </label>
              </div>
            </fieldset>

            <fieldset v-if="needsShift" class="field fieldset">
              <legend class="field-label">กะที่ลา</legend>
              <div class="shift-list">
                <label
                  v-for="item in shifts"
                  :key="item"
                  class="shift-chip"
                  :class="{ 'shift-chip--active': shift === item }"
                >
                  <input
                    v-model="shift"
                    class="shift-input"
                    type="radio"
                    name="leave-shift"
                    :value="item"
                  />
                  <span>{{ item }}</span>
                </label>
              </div>
            </fieldset>

            <div v-if="needsReason" class="field">
              <div class="field-head">
                <label class="field-label" for="reason">เหตุผล</label>
                <span class="field-hint field-hint--inline">{{ reasonHint }}</span>
              </div>
              <textarea
                id="reason"
                v-model="reason"
                class="reason-input"
                :maxlength="REASON_MAX_LENGTH"
                rows="3"
                placeholder="ระบุเหตุผลสั้น ๆ"
              ></textarea>
              <div class="reason-count">{{ reason.length }}/{{ REASON_MAX_LENGTH }}</div>
            </div>

            <p v-if="submitError" class="error-text" role="alert">{{ submitError }}</p>

            <button
              type="button"
              class="submit-btn"
              :disabled="!canSubmit"
              @click="submitRegistration"
            >
              <span v-if="submitting" class="submit-spinner" aria-hidden="true"></span>
              {{ submitting ? 'กำลังบันทึก…' : 'ยืนยันการลงทะเบียน' }}
            </button>
          </section>

          <section v-else key="other-state-section" class="card state-card">
            <div class="state-icon state-icon--warning">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <h2 class="card-title">{{ stateTitle }}</h2>
            <p class="card-text">{{ context?.message }}</p>
            <p v-if="state === 'before' && windowText" class="card-text strong">{{ windowText }}</p>
          </section>
        </transition>
      </template>
    </main>

    <v-dialog :model-value="dialogOpen" max-width="420" persistent>
      <div class="dialog-card" role="dialog" aria-modal="true">
        <h2 class="dialog-title">{{ stateTitle }}</h2>
        <p class="dialog-text">{{ context?.message }}</p>
        <p v-if="state === 'before' && windowText" class="dialog-window">{{ windowText }}</p>
        <div class="dialog-actions">
          <button type="button" class="dialog-btn" @click="dialogOpen = false">ตกลง</button>
        </div>
      </div>
    </v-dialog>
  </div>
</template>

<style scoped>
.page {
  --primary: var(--ink);
  --primary-container: var(--ink);
  --secondary-container: var(--scene);
  --secondary: var(--ink);
  --surface: var(--paper);
  --surface-lowest: var(--paper-raised);
  --surface-low: var(--paper);
  --surface-container: var(--paper);
  --on-surface: var(--ink);
  --on-surface-variant: var(--ink-muted);
  --outline-variant: var(--edge);
  --error: var(--danger);

  width: 100%;
  max-width: 100%;
  min-height: 100vh;
  overflow-x: hidden;
  padding: 20px 16px 40px;
  background: var(--scene);
  background-image: linear-gradient(180deg, #e9d3cf 0%, #f0dedb 46%, #e6cbc4 100%);
  color: var(--on-surface);
  font-family: 'Sarabun', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}

.shell {
  width: 100%;
  max-width: 480px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* Header */
.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 2px 2px 6px;
}

.brand-mark {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  display: grid;
  place-items: center;
  border-radius: 11px;
  background: var(--primary);
  color: var(--surface-lowest);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.brand-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.brand-label {
  font-size: 15px;
  font-weight: 600;
  color: var(--primary);
  letter-spacing: -0.2px;
}

.brand-sub {
  font-size: 13px;
  color: var(--on-surface-variant);
}

/* Cards */
.card {
  width: 100%;
  min-width: 0;
  padding: 20px;
  border-radius: 18px;
  background: var(--surface-lowest);
  border: 1px solid var(--surface-container);
}

/* Meeting header */
.meeting-card {
  width: 100%;
  min-width: 0;
  padding: 20px;
  border-radius: 18px;
  background: var(--primary);
  color: #ffffff;
}

.meeting-eyebrow {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.8px;
  text-transform: uppercase;
  color: #c9c0bc;
}

.meeting-name {
  font-family: var(--font-title);
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: -0.3px;
  color: #ffffff;
  overflow-wrap: anywhere;
}

.meeting-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(250, 246, 244, 0.08);
  color: #e4dbd7;
}

.meeting-meta__label {
  font-size: 13px;
  font-weight: 500;
  color: #c9c0bc;
}

.meeting-meta__value {
  flex: 1 1 100%;
  font-size: 13.5px;
  font-weight: 600;
  color: #ffffff;
  overflow-wrap: anywhere;
}

/* State cards */
.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 20px;
  text-align: center;
}

.state-icon {
  width: 46px;
  height: 46px;
  border-radius: 50%;
  display: grid;
  place-items: center;
}

.state-icon--error {
  background: #fdecec;
  color: var(--error);
}

.state-icon--warning {
  background: var(--surface-low);
  color: var(--primary-container);
}

.card-title {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 600;
  color: var(--primary);
  letter-spacing: -0.2px;
}

.card-title--center {
  text-align: center;
  margin-top: 4px;
}

.card-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--on-surface-variant);
}

.card-text.strong {
  margin-top: 8px;
  padding: 6px 12px;
  border-radius: 10px;
  background: var(--surface-low);
  font-weight: 600;
  color: var(--primary-container);
}

/* Form fields */
.field {
  margin-bottom: 20px;
  min-width: 0;
}

.field:last-of-type {
  margin-bottom: 16px;
}

.fieldset {
  margin: 0 0 20px;
  padding: 0;
  border: 0;
}

.fieldset legend {
  padding: 0;
}

.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--on-surface);
}

.field-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 10px;
}

.field-head .field-label {
  margin-bottom: 8px;
}

.field-hint {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--on-surface-variant);
}

.field-hint--inline {
  margin: 0 0 8px;
}

/* Employee select (Vuetify) */
.register-select :deep(.v-field) {
  border-radius: 12px;
  background: var(--surface-lowest);
  font-size: 14.5px;
}

.register-select :deep(.v-field__outline) {
  --v-field-border-opacity: 1;
  color: var(--outline-variant);
}

.register-select :deep(.v-field--focused .v-field__outline) {
  color: var(--primary);
}

/* The field border is the focus ring; the inner input must not draw a second. */
.register-select :deep(input:focus-visible) {
  outline: none;
}

.register-select :deep(input::placeholder) {
  color: var(--ink-muted);
  opacity: 1;
}

.register-select :deep(.v-label) {
  font-size: 14px;
  color: var(--on-surface-variant);
}

.register-select :deep(.v-select__selection-text),
.register-select :deep(input) {
  color: var(--on-surface);
}

/* Read-only employee details */
.readout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin: -8px 0 20px;
  padding: 14px;
  border-radius: 14px;
  background: var(--surface-low);
}

.readout-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.readout-label {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.3px;
  text-transform: uppercase;
  color: var(--on-surface-variant);
}

.readout-value {
  font-size: 14px;
  font-weight: 600;
  color: var(--on-surface);
  overflow-wrap: anywhere;
}

/* Status cards with real radio inputs */
.status-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.status-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 12px 14px;
  border: 1.5px solid var(--outline-variant);
  border-radius: 14px;
  background: var(--surface-lowest);
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.status-card--active {
  border-color: var(--primary);
  background: var(--surface-low);
  box-shadow: inset 0 0 0 1px var(--primary);
}

.status-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  opacity: 0;
  pointer-events: none;
}

.status-radio {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border: 2px solid var(--outline-variant);
  border-radius: 50%;
  background: var(--surface-lowest);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.status-card--active .status-radio {
  border-color: var(--primary);
  box-shadow: inset 0 0 0 4px var(--surface-lowest), inset 0 0 0 12px var(--primary);
}

.status-card:focus-within {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.status-text {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 500;
  color: var(--on-surface);
  overflow-wrap: anywhere;
}

.status-dot {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--outline-variant);
}

.status-dot--success {
  background: #1c6b3f;
}

.status-dot--grey {
  background: var(--edge);
}

.status-dot--orange {
  background: #b4690e;
}

.status-dot--blue {
  background: #3d5a80;
}

/* Shift chips */
.shift-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.shift-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 10px 16px;
  border: 1.5px solid var(--outline-variant);
  border-radius: 999px;
  background: var(--surface-lowest);
  font-size: 14px;
  font-weight: 500;
  color: var(--on-surface);
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.shift-chip--active {
  border-color: var(--primary);
  background: var(--primary);
  color: #ffffff;
}

.shift-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}

.shift-chip:focus-within {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

/* Someone picked from the list who already registered */
.registered-note {
  margin: -8px 0 20px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--surface-low);
  color: var(--on-surface-variant);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.55;
}

/* Reason */
.reason-input {
  display: block;
  width: 100%;
  min-width: 0;
  padding: 12px 14px;
  border: 1.5px solid var(--outline-variant);
  border-radius: 12px;
  background: var(--surface-lowest);
  color: var(--on-surface);
  font-family: inherit;
  font-size: 14.5px;
  line-height: 1.6;
  resize: vertical;
}

.reason-input::placeholder {
  color: var(--ink-muted);
}

.reason-input:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(33, 33, 33, 0.12);
}

.reason-count {
  margin-top: 6px;
  text-align: right;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--on-surface-variant);
}

/* Error */
.error-text {
  margin: 0 0 16px;
  padding: 12px 14px;
  border-radius: 12px;
  background: #fdecec;
  border: 1px solid #f3c6c6;
  color: var(--error);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}

/* Submit */
.submit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 50px;
  padding: 0 20px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.1px;
  cursor: pointer;
  transition: filter 0.15s ease, transform var(--motion-press) ease;
}

.submit-btn:active:not(:disabled) {
  transform: scale(var(--motion-scale));
}

.submit-btn:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.submit-btn:disabled {
  border-color: var(--edge);
  background: transparent;
  color: var(--ink-muted);
  cursor: not-allowed;
}

.submit-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid var(--edge);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Receipt */
.receipt-card {
  padding: 24px 20px 20px;
  border-color: #cfe3d8;
}

.receipt-badge {
  width: 52px;
  height: 52px;
  margin: 0 auto 12px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--primary);
  color: #ffffff;
  animation: badge-pop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}

@keyframes badge-pop {
  from {
    opacity: 0;
    transform: scale(0.7);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.receipt-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 18px 0 0;
  padding: 16px;
  border-radius: 14px;
  background: var(--surface-low);
}

.receipt-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--surface-container);
}

.receipt-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.receipt-row dt {
  flex: 0 0 auto;
  font-size: 13px;
  color: var(--on-surface-variant);
}

.receipt-row dd {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  text-align: right;
  color: var(--on-surface);
  overflow-wrap: anywhere;
}

.receipt-status {
  color: var(--secondary);
  font-weight: 700;
}

.receipt-note {
  margin: 16px 0 0;
  font-size: 13px;
  font-weight: 500;
  text-align: center;
  color: var(--on-surface-variant);
}

/* Someone already on the list: the same readout as a receipt, not an error */
.duplicate-card .state-icon {
  margin: 0 auto 12px;
}

.duplicate-lead {
  text-align: center;
  margin-bottom: 4px;
}

.duplicate-btn {
  margin-top: 18px;
}

/* Transition */
.fade-slide-enter-active,
.fade-slide-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.fade-slide-enter-from,
.fade-slide-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

/* Dialog (teleported outside .page, so colours and font are set here) */
.dialog-card {
  padding: 24px;
  border-radius: 20px;
  background: #ffffff;
  color: var(--ink);
  font-family: 'Sarabun', system-ui, sans-serif;
  box-shadow: 0 18px 40px rgba(33, 33, 33, 0.18);
}

.dialog-title {
  margin: 0 0 10px;
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

.dialog-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.dialog-window {
  display: inline-block;
  margin: 12px 0 0;
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--paper);
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 20px;
}

.dialog-btn {
  min-height: 44px;
  padding: 0 20px;
  border: 0;
  border-radius: 12px;
  background: var(--ink);
  color: #ffffff;
  font-family: inherit;
  font-size: 14.5px;
  font-weight: 600;
  cursor: pointer;
}

.dialog-btn:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

@media (min-width: 600px) {
  .readout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}

@media (hover: hover) and (pointer: fine) {
  .status-card:hover {
    border-color: var(--primary-container);
    background: var(--surface-low);
  }

  .shift-chip:hover {
    border-color: var(--primary-container);
    background: var(--surface-low);
  }

  .submit-btn:hover:not(:disabled) {
    filter: brightness(1.04);
  }
}
</style>
