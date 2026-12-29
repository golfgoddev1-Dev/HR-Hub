<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { getCached } from '../lib/data-cache.js'
import {
  DATA_KEYS,
  SHARED_TTL_MS,
  errorTextOf,
  invalidateLeaveSettings,
  loaders,
} from '../lib/shared-data.js'

const LOAD_ERROR = 'โหลดการตั้งค่าไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่'
const LEAVE_SAVE_ERROR = 'บันทึกการตั้งค่าการเก็บข้อมูลไม่สำเร็จ กรุณาลองใหม่'
const LEAVE_DAYS_ERROR = 'จำนวนวันต้องอยู่ระหว่าง 730 ถึง 3650 วัน'
const PREVIEW_ERROR = 'โหลดตัวอย่างข้อมูลไม่สำเร็จ กรุณาลองใหม่'
const PURGE_LOAD_ERROR = 'โหลดการตั้งค่าการลบข้อมูลพนักงานที่ลาออกไม่สำเร็จ'
const PURGE_SAVE_ERROR = 'บันทึกจำนวนวันเก็บข้อมูลพนักงานที่ลาออกไม่สำเร็จ กรุณาลองใหม่'

const loading = ref(true)
const errorMessage = ref('')
const notice = ref('')
// Which card the last action belongs to, so its answer shows beside its button.
const feedbackAt = ref('certificate')
const saving = ref(false)
const configured = ref(false)
const limits = ref({ min: 30, max: 365, default: 90 })
const days = ref(90)

const leaveEnabled = ref(false)
const leaveDays = ref(730)
const savedLeaveDays = ref(730)
const leaveLimits = ref({ min: 730, max: 3650, default: 730 })
const leaveSaving = ref(false)

// Preview + confirmation before enabling, or before changing the window while
// deletion is already on. Nothing is deleted until the daily job runs.
const dialogOpen = ref(false)
const previewLoading = ref(false)
const previewError = ref('')
const preview = ref({ leaveRequests: 0, certificateFiles: 0 })
const pending = ref({ mode: 'enable', enabled: true, days: 730 })

// Resigned (inactive) employees: kept for N days after deactivation, then the
// daily job erases them and all their data. Always on; HR sets N. Its own
// endpoint (/api/leave/hr/settings/employee-purge), so PUT /settings keeps its
// exact shape.
const purge = ref({
  loading: true,
  installed: true,
  days: 365,
  saved: 365,
  limits: { min: 30, max: 3650, default: 365 },
  saving: false,
  error: '',
  notice: '',
})
const purgeDialog = ref(false)
const purgePreview = ref({ loading: false, error: '', due: 0, inactive: 0, effectiveDays: 0 })

// Erasure waits for the longer of this window and the leave-record retention
// (the same max the database applies), so leave records are never cut short.
const purgeWait = computed(() => Math.max(purge.value.saved, Number(savedLeaveDays.value) || 0))

const purgeValid = computed(() => {
  const value = Number(purge.value.days)
  return (
    Number.isInteger(value) &&
    value >= purge.value.limits.min &&
    value <= purge.value.limits.max
  )
})

const purgeDaysError = computed(() =>
  purgeValid.value
    ? ''
    : `จำนวนวันต้องเป็นจำนวนเต็มระหว่าง ${purge.value.limits.min} ถึง ${purge.value.limits.max} วัน`
)

async function loadPurge() {
  purge.value.loading = true
  purge.value.error = ''
  try {
    const response = await fetch('/api/leave/hr/settings/employee-purge', {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      purge.value.error = typeof data.message === 'string' ? data.message : PURGE_LOAD_ERROR
      return
    }
    purge.value.installed = data.installed === true
    if (data.limits) purge.value.limits = data.limits
    purge.value.days = Number(data.days)
    purge.value.saved = Number(data.days)
  } catch {
    purge.value.error = PURGE_LOAD_ERROR
  } finally {
    purge.value.loading = false
  }
}

async function askPurgeSave() {
  purge.value.notice = ''
  purge.value.error = ''
  if (!purgeValid.value) {
    purge.value.error = purgeDaysError.value
    return
  }
  if (Number(purge.value.days) === purge.value.saved) {
    purge.value.notice = 'จำนวนวันไม่เปลี่ยนแปลง'
    return
  }
  const chosen = Number(purge.value.days)
  purgePreview.value = {
    loading: true,
    error: '',
    due: 0,
    inactive: 0,
    effectiveDays: Math.max(chosen, Number(savedLeaveDays.value) || 0),
  }
  purgeDialog.value = true
  try {
    const response = await fetch(
      `/api/leave/hr/settings/employee-purge/preview?days=${encodeURIComponent(chosen)}`,
      { credentials: 'same-origin' }
    )
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) throw new Error('preview')
    purgePreview.value = {
      loading: false,
      error: '',
      due: Number(data.due) || 0,
      inactive: Number(data.inactive) || 0,
      effectiveDays: Number(data.effectiveDays) || purgePreview.value.effectiveDays,
    }
  } catch {
    purgePreview.value = { ...purgePreview.value, loading: false, error: PREVIEW_ERROR }
  }
}

async function confirmPurgeSave() {
  if (purge.value.saving || purgePreview.value.loading) return
  purge.value.saving = true
  purge.value.error = ''
  try {
    const response = await fetch('/api/leave/hr/settings/employee-purge', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: Number(purge.value.days) }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      purge.value.error = typeof data.message === 'string' ? data.message : PURGE_SAVE_ERROR
      purgeDialog.value = false
      return
    }
    purge.value.days = Number(data.days)
    purge.value.saved = Number(data.days)
    purge.value.notice = 'บันทึกจำนวนวันเก็บข้อมูลพนักงานที่ลาออกแล้ว'
    purgeDialog.value = false
  } catch {
    purge.value.error = PURGE_SAVE_ERROR
    purgeDialog.value = false
  } finally {
    purge.value.saving = false
  }
}

function cancelPurgeSave() {
  if (purge.value.saving) return
  purgeDialog.value = false
}

const valid = computed(() => {
  const value = Number(days.value)
  return Number.isInteger(value) && value >= limits.value.min && value <= limits.value.max
})

const leaveDaysValid = computed(() => {
  const value = Number(leaveDays.value)
  return (
    Number.isInteger(value) &&
    value >= leaveLimits.value.min &&
    value <= leaveLimits.value.max
  )
})

const leaveDaysError = computed(() => (leaveDaysValid.value ? '' : LEAVE_DAYS_ERROR))

async function load() {
  loading.value = true
  errorMessage.value = ''
  try {
    const data = await getCached(DATA_KEYS.hrSettings, loaders.hrSettings, {
      ttlMs: SHARED_TTL_MS,
    })
    configured.value = data.configured === true
    days.value = Number(data.certificateRetentionDays)
    if (data.limits) limits.value = data.limits

    leaveEnabled.value = data.leaveRetentionEnabled === true
    leaveDays.value = Number(data.leaveRetentionDays)
    savedLeaveDays.value = Number(data.leaveRetentionDays)
    if (data.leaveRetentionLimits) leaveLimits.value = data.leaveRetentionLimits
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

async function putSettings(payload) {
  const response = await fetch('/api/leave/hr/settings', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok !== true) {
    errorMessage.value = typeof data.message === 'string' ? data.message : LEAVE_SAVE_ERROR
    return null
  }
  return data
}

async function save() {
  if (!valid.value || saving.value) return
  saving.value = true
  feedbackAt.value = 'certificate'
  notice.value = ''
  errorMessage.value = ''
  try {
    const response = await fetch('/api/leave/hr/settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ certificateRetentionDays: Number(days.value) }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    configured.value = true
    days.value = Number(data.certificateRetentionDays)
    notice.value = 'บันทึกการตั้งค่าแล้ว'
    // The leave catalog carries the retention value too.
    invalidateLeaveSettings()
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

async function saveLeaveRetention(payload, successText) {
  if (leaveSaving.value) return false
  feedbackAt.value = 'leave'
  leaveSaving.value = true
  notice.value = ''
  errorMessage.value = ''
  try {
    const data = await putSettings(payload)
    if (!data) return false
    leaveEnabled.value = data.leaveRetentionEnabled === true
    leaveDays.value = Number(data.leaveRetentionDays)
    savedLeaveDays.value = Number(data.leaveRetentionDays)
    notice.value = successText
    invalidateLeaveSettings()
    return true
  } catch {
    errorMessage.value = LEAVE_SAVE_ERROR
    return false
  } finally {
    leaveSaving.value = false
  }
}

async function openConfirmation(mode) {
  feedbackAt.value = 'leave'
  notice.value = ''
  errorMessage.value = ''
  if (!leaveDaysValid.value) {
    errorMessage.value = LEAVE_DAYS_ERROR
    return
  }
  const chosen = Number(leaveDays.value)
  pending.value = {
    mode,
    enabled: mode === 'enable' ? true : leaveEnabled.value,
    days: chosen,
  }
  preview.value = { leaveRequests: 0, certificateFiles: 0 }
  previewError.value = ''
  previewLoading.value = true
  dialogOpen.value = true

  try {
    const response = await fetch(
      `/api/leave/hr/settings/leave-retention/preview?days=${encodeURIComponent(chosen)}`,
      { credentials: 'same-origin' }
    )
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) throw new Error('preview')
    preview.value = {
      leaveRequests: Number(data.leaveRequests) || 0,
      certificateFiles: Number(data.certificateFiles) || 0,
    }
  } catch {
    previewError.value = PREVIEW_ERROR
  } finally {
    previewLoading.value = false
  }
}

async function onLeaveToggle(event) {
  const input = event.target
  const next = input.checked === true
  // The switch only moves after the server confirms; a cancel leaves it off.
  input.checked = false

  if (!next) {
    await saveLeaveRetention({ leaveRetentionEnabled: false }, 'ปิดการลบข้อมูลอัตโนมัติแล้ว')
    input.checked = leaveEnabled.value
    return
  }

  await openConfirmation('enable')
}

async function saveLeaveDays() {
  feedbackAt.value = 'leave'
  notice.value = ''
  errorMessage.value = ''
  if (!leaveDaysValid.value) {
    errorMessage.value = LEAVE_DAYS_ERROR
    return
  }
  if (Number(leaveDays.value) === Number(savedLeaveDays.value) && leaveEnabled.value) {
    notice.value = 'จำนวนวันไม่เปลี่ยนแปลง'
    return
  }
  if (leaveEnabled.value) {
    await openConfirmation('days')
    return
  }
  await saveLeaveRetention(
    { leaveRetentionDays: Number(leaveDays.value) },
    'บันทึกจำนวนวันแล้ว'
  )
}

async function confirmLeaveChange() {
  if (previewLoading.value || leaveSaving.value) return
  const action = pending.value
  const payload =
    action.mode === 'enable'
      ? { leaveRetentionEnabled: true, leaveRetentionDays: action.days }
      : { leaveRetentionDays: action.days }
  const ok = await saveLeaveRetention(
    payload,
    action.mode === 'enable' ? 'เปิดการลบข้อมูลอัตโนมัติแล้ว' : 'บันทึกจำนวนวันแล้ว'
  )
  if (ok) dialogOpen.value = false
}

function cancelLeaveChange() {
  if (leaveSaving.value) return
  dialogOpen.value = false
  // The switch the person pressed is behind the dialog, so focus goes back to it.
  nextTick(() => document.getElementById('leave-retention-enabled')?.focus())
}

onMounted(() => {
  load()
  loadPurge()
})
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <h1 class="form-title">ตั้งค่าใบลา</h1>
        <p class="sub">
          จำนวนวันเก็บไฟล์ใบรับรองแพทย์ · งานลบไฟล์อัตโนมัติรันวันละครั้ง (09:00 น.)
          และลบเฉพาะไฟล์ที่เกินกำหนด
        </p>
      </div>

      <!-- Stays a v-alert: without one here the bundler folds Vuetify's icon module into the entry JS (+4.7 kB). -->
      <v-alert v-if="!loading && !configured" variant="text" class="form-alert alert-warn" role="status">
        ยังไม่มีตาราง <code>leave_settings</code> — กรุณารันไฟล์
        <code>worker/sql/leave-retention-settings.sql</code> ก่อนบันทึกค่า
      </v-alert>

      <section class="card">
        <AppLoader v-if="loading" label="กำลังโหลด…" />

        <template v-else>
          <label class="form-label" for="retention">เก็บใบรับรองแพทย์ (วัน)</label>
          <input
            id="retention"
            v-model.number="days"
            class="form-control"
            type="number"
            :min="limits.min"
            :max="limits.max"
          />
          <p class="form-hint">
            อนุญาต {{ limits.min }}–{{ limits.max }} วัน · ค่าเริ่มต้น {{ limits.default }} วัน
          </p>
          <p v-if="!valid" class="form-error">ค่าที่กรอกอยู่นอกช่วงที่อนุญาต</p>

          <p v-if="notice && feedbackAt === 'certificate'" class="notice" role="status">{{ notice }}</p>
          <p v-if="errorMessage && feedbackAt === 'certificate'" class="form-alert" role="alert">{{ errorMessage }}</p>

          <button type="button" class="form-btn form-btn--primary primary-btn" :disabled="!valid || saving" @click="save">
            {{ saving ? 'กำลังบันทึก…' : 'บันทึกการตั้งค่า' }}
          </button>

          <p class="note">
            ผลกระทบ: เมื่อไฟล์หมดอายุ ระบบจะลบไฟล์ใน bucket <code>leave-certificates</code>
            แล้วล้างค่า <code>medical_certificate_url</code> ของใบลานั้น (ตัวเลขวันลาและสถานะไม่เปลี่ยน)
          </p>
        </template>
      </section>

      <section v-if="!loading" class="card retention-card">
        <h2 class="card-title">เก็บข้อมูลใบลา</h2>
        <p class="form-hint">
          ลบใบลาที่อนุมัติแล้ว ปฏิเสธแล้ว หรือยกเลิกแล้ว เมื่อสิ้นสุดเกินจำนวนวันที่กำหนด
          ใบลาที่ยังรออนุมัติจะไม่ถูกลบ · ค่าเริ่มต้นปิดไว้
        </p>

        <label class="toggle-row" for="leave-retention-enabled">
          <input
            id="leave-retention-enabled"
            type="checkbox"
            :checked="leaveEnabled"
            :disabled="leaveSaving"
            @change="onLeaveToggle"
          />
          <span>เปิดการลบข้อมูลใบลาอัตโนมัติ</span>
        </label>
        <p class="form-hint" :class="{ on: leaveEnabled }">
          สถานะ: {{ leaveEnabled ? 'เปิดใช้งาน' : 'ปิดใช้งาน' }}
        </p>

        <label class="form-label" for="leave-retention-days">เก็บข้อมูลใบลา (วัน)</label>
        <input
          id="leave-retention-days"
          v-model.number="leaveDays"
          class="form-control"
          type="number"
          :min="leaveLimits.min"
          :max="leaveLimits.max"
        />
        <p class="form-hint">
          อนุญาต {{ leaveLimits.min }}–{{ leaveLimits.max }} วัน · ค่าเริ่มต้น
          {{ leaveLimits.default }} วัน (5 ปี)
        </p>
        <p v-if="!leaveDaysValid" class="form-error leave-days-error">{{ leaveDaysError }}</p>

        <p v-if="notice && feedbackAt === 'leave'" class="notice" role="status">{{ notice }}</p>
        <p v-if="errorMessage && feedbackAt === 'leave'" class="form-alert" role="alert">{{ errorMessage }}</p>
        <button type="button" class="form-btn form-btn--primary primary-btn" :disabled="leaveSaving" @click="saveLeaveDays">
          {{ leaveSaving ? 'กำลังบันทึก…' : 'บันทึกจำนวนวันเก็บข้อมูล' }}
        </button>

        <p class="note">
          เมื่อเปิดใช้ งานประจำวันเวลา 02:00 UTC จะลบใบลาตามเกณฑ์ข้างต้น
          พร้อมไฟล์ใบรับรองแพทย์ที่เกี่ยวข้อง แถวลูกถูกลบก่อนแถวหลักและจำกัดจำนวนต่อรอบ
          ทุกการเปลี่ยนค่าถูกบันทึกในประวัติการใช้งาน
        </p>
      </section>

      <section class="card retention-card purge-card" aria-labelledby="purge-title">
        <h2 id="purge-title" class="card-title">เก็บข้อมูลพนักงานที่ลาออก</h2>
        <p class="form-hint">
          พนักงานที่ถูกปิดการใช้งาน (ลาออก) จะถูกลบข้อมูลทั้งหมดถาวร รวมประวัติการลา การประชุม
          และไฟล์ใบรับรองแพทย์ · กู้คืนไม่ได้ · ระบบรอจนครบทั้งจำนวนวันนี้และระยะเก็บข้อมูลใบลา
          (ใช้ค่าที่นานกว่า)
        </p>

        <AppLoader v-if="purge.loading" label="กำลังโหลด…" />

        <template v-else>
          <p v-if="!purge.installed" class="form-alert alert-warn" role="status">
            ยังไม่ได้ติดตั้งการตั้งค่านี้ — กรุณารันไฟล์
            <code>worker/sql/employee-deactivation-purge.sql</code> ก่อน (ระหว่างนี้ระบบยังไม่ลบใคร)
          </p>

          <label class="form-label" for="employee-purge-days">เก็บข้อมูลพนักงานที่ลาออกกี่วันก่อนลบถาวร</label>
          <input
            id="employee-purge-days"
            v-model.number="purge.days"
            class="form-control"
            type="number"
            inputmode="numeric"
            :min="purge.limits.min"
            :max="purge.limits.max"
            :disabled="!purge.installed || purge.saving"
            :aria-invalid="purgeValid ? 'false' : 'true'"
            aria-describedby="employee-purge-range"
          />
          <p id="employee-purge-range" class="form-hint">
            อนุญาต {{ purge.limits.min }}–{{ purge.limits.max }} วัน · ค่าเริ่มต้น
            {{ purge.limits.default }} วัน (1 ปี)
          </p>
          <p class="form-hint purge-wait">
            ตอนนี้ระบบลบจริงหลังปิดการใช้งาน {{ purgeWait }} วัน
            (ค่านี้ {{ purge.saved }} วัน · เก็บข้อมูลใบลา {{ savedLeaveDays }} วัน)
          </p>
          <p v-if="!purgeValid" class="form-error purge-days-error">{{ purgeDaysError }}</p>
          <p v-if="purge.notice" class="notice" role="status">{{ purge.notice }}</p>
          <p v-if="purge.error" class="form-error" role="alert">{{ purge.error }}</p>

          <button
            type="button"
            class="form-btn form-btn--primary primary-btn purge-save"
            :disabled="!purge.installed || purge.saving"
            @click="askPurgeSave"
          >
            {{ purge.saving ? 'กำลังบันทึก…' : 'บันทึกจำนวนวันเก็บข้อมูลพนักงานที่ลาออก' }}
          </button>
        </template>

        <p class="note">
          งานประจำวันเวลา 02:00 UTC ลบไม่เกิน 5 คนต่อรอบ และข้ามคนที่ยังเป็นผู้ดูแลระบบ
          เจ้าหน้าที่ HR ผู้ดูแลการประชุม หรือผู้อนุมัติ เปิดใช้งานพนักงานอีกครั้งก่อนครบกำหนดเพื่อยกเลิกการลบ
          ทุกการลบและการเปลี่ยนค่าถูกบันทึกในประวัติการใช้งานโดยไม่มีข้อมูลส่วนตัว
        </p>
      </section>

      <v-dialog v-model="purgeDialog" max-width="520" :persistent="purge.saving || purgePreview.loading">
        <div class="dialog-card">
          <h2 class="dialog-title">ยืนยันจำนวนวันเก็บข้อมูลพนักงานที่ลาออก</h2>
          <p class="dialog-text">
            พนักงานที่ปิดการใช้งานเกิน <strong>{{ purgePreview.effectiveDays }}</strong> วัน
            จะถูกลบข้อมูลทั้งหมดถาวรในรอบประจำวันเวลา 02:00 UTC ครั้งถัดไป
            (ค่านี้ {{ purge.days }} วัน หรือระยะเก็บข้อมูลใบลา แล้วแต่อย่างไหนนานกว่า)
          </p>
          <p v-if="purgePreview.loading" class="form-hint">กำลังตรวจสอบข้อมูล…</p>
          <ul v-else class="dialog-list purge-preview-counts">
            <li>พนักงานที่ครบกำหนดลบตอนนี้: {{ purgePreview.due }} คน</li>
            <li>พนักงานที่ปิดการใช้งานทั้งหมด: {{ purgePreview.inactive }} คน</li>
          </ul>
          <p v-if="purgePreview.error" class="form-error">{{ purgePreview.error }}</p>

          <div class="dialog-actions">
            <button type="button" class="form-btn cancel" :disabled="purge.saving" @click="cancelPurgeSave">
              ยกเลิก
            </button>
            <button
              type="button"
              class="form-btn confirm confirm-purge-btn"
              :disabled="purgePreview.loading || purge.saving"
              @click="confirmPurgeSave"
            >
              {{ purge.saving ? 'กำลังบันทึก…' : 'ยืนยัน' }}
            </button>
          </div>
        </div>
      </v-dialog>

      <v-dialog v-model="dialogOpen" max-width="520" :persistent="leaveSaving || previewLoading">
        <div class="dialog-card">
          <h2 class="dialog-title">
            {{
              pending.mode === 'enable'
                ? 'ยืนยันเปิดการลบข้อมูลอัตโนมัติ'
                : 'ยืนยันจำนวนวันเก็บข้อมูล'
            }}
          </h2>
          <p class="dialog-text">
            ข้อมูลใบลาที่สิ้นสุดเกิน <strong>{{ pending.days }}</strong> วัน
            จะถูกลบในรอบประจำวันเวลา 02:00 UTC ครั้งถัดไป
            และไฟล์ใบรับรองแพทย์ที่เกี่ยวข้องจะถูกลบด้วย
          </p>

          <p v-if="previewLoading" class="form-hint">กำลังตรวจสอบข้อมูล…</p>
          <ul v-else class="dialog-list leave-preview-counts">
            <li>ใบลาที่จะถูกลบตอนนี้: {{ preview.leaveRequests }} รายการ</li>
            <li>ไฟล์ใบรับรองแพทย์ที่จะถูกลบตอนนี้: {{ preview.certificateFiles }} ไฟล์</li>
          </ul>
          <p v-if="previewError" class="form-error">{{ previewError }}</p>
          <p v-if="errorMessage" class="form-alert dialog-alert" role="alert">{{ errorMessage }}</p>

          <div class="dialog-actions">
            <button
              type="button"
              class="form-btn cancel"
              :disabled="leaveSaving"
              @click="cancelLeaveChange"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              class="form-btn confirm confirm-leave-btn"
              :disabled="previewLoading || leaveSaving"
              @click="confirmLeaveChange"
            >
              {{ leaveSaving ? 'กำลังบันทึก…' : 'ยืนยัน' }}
            </button>
          </div>
        </div>
      </v-dialog>
    </main>
</template>

<style scoped>
.content {
  max-width: 720px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
  margin-bottom: 16px;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.card {
  margin-bottom: 16px;
  padding: 20px;
  border-radius: 20px;
}

.card-title {
  margin: 0 0 16px;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
}

.primary-btn {
  width: 100%;
  margin-top: 16px;
}

.on {
  font-weight: 600;
  color: #1c6b3f;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  margin-top: 8px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
  cursor: pointer;
}

.toggle-row input {
  width: 22px;
  height: 22px;
  accent-color: var(--ink);
}

.toggle-row + .form-hint {
  margin-bottom: 16px;
}

.purge-card .card-title + .form-hint {
  margin-bottom: 16px;
}

.notice {
  margin: 16px 0 0;
  padding: 12px 16px;
  border: 1px solid #1c6b3f;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  line-height: 1.6;
}

.form-alert {
  margin: 16px 0 0;
}

.form-alert.alert-warn {
  margin: 0 0 16px;
}

.note {
  margin: 20px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--line);
  font-size: 14px;
  line-height: 1.7;
  color: var(--ink-muted);
}

/* These dialogs erase records, so the confirm button is the danger colour. */
.dialog-card {
  padding: 24px;
  border-radius: 20px;
  background: var(--paper);
  color: var(--ink);
}

.dialog-title {
  margin: 0 0 12px;
  font: 600 20px/1.4 var(--font-title);
}

.dialog-text,
.dialog-list {
  margin: 0 0 12px;
  font-size: 16px;
  line-height: 1.7;
  color: var(--ink-body);
}

.dialog-list {
  padding-left: 20px;
  color: var(--ink);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 20px;
}

.confirm:not(:disabled) {
  --btn-fill: var(--danger);
  border-color: var(--danger);
  background: var(--danger);
  color: var(--on-ink);
}

@media (hover: hover) and (pointer: fine) {
  .confirm:not(:disabled):hover {
    background: #861616;
  }
}

@media (max-width: 480px) {
  .dialog-actions {
    flex-direction: column-reverse;
  }
}
</style>
