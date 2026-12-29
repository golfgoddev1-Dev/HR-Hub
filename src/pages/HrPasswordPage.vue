<script setup>
import { onBeforeUnmount, ref } from 'vue'
import EmployeePicker from '../components/EmployeePicker.vue'
import { postJson } from '../api.js'

// The Worker returns the raw value exactly once. It is kept in memory only and
// dropped when this page is left or reloaded; nothing is written to storage.
const INITIAL_ERROR = 'สร้างรหัสผ่านเริ่มต้นไม่สำเร็จ กรุณาลองใหม่'
const RESET_ERROR = 'สร้างรหัสรีเซ็ตไม่สำเร็จ กรุณาลองใหม่'

const initialEmployee = ref(null)
const resetEmployee = ref(null)
const initialBusy = ref(false)
const resetBusy = ref(false)
const initialError = ref('')
const resetError = ref('')
const initialResult = ref(null)
const resetResult = ref(null)
const copyNotice = ref('')
const copyFailed = ref(false)
// Which of the two values was copied, so the answer shows beside its button.
const copiedIn = ref('')

function employeeLabel(item) {
  if (!item) return ''
  const name = item.fullName || ''
  const prefix = item.namePrefix
  const withPrefix = prefix && name && !name.startsWith(prefix) ? `${prefix} ${name}` : name
  const label = withPrefix || '—'
  return item.employeeCode ? `${label} (${item.employeeCode})` : label
}

function formatExpiry(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value ?? ''
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

async function issueInitialPin() {
  if (initialBusy.value || !initialEmployee.value) return
  const employee = initialEmployee.value
  initialBusy.value = true
  initialError.value = ''
  initialResult.value = null
  copyNotice.value = ''
  try {
    const { status, data } = await postJson(
      `/api/hr/employees/${encodeURIComponent(employee.id)}/initial-pin`,
      {}
    )
    if (status !== 200 || data.ok !== true) {
      initialError.value = typeof data.message === 'string' ? data.message : INITIAL_ERROR
      return
    }
    initialResult.value = {
      value: String(data.pin ?? ''),
      employee: employeeLabel(employee),
    }
    initialEmployee.value = null
  } catch {
    initialError.value = INITIAL_ERROR
  } finally {
    initialBusy.value = false
  }
}

async function issueResetCode() {
  if (resetBusy.value || !resetEmployee.value) return
  const employee = resetEmployee.value
  resetBusy.value = true
  resetError.value = ''
  resetResult.value = null
  copyNotice.value = ''
  try {
    const { status, data } = await postJson(
      `/api/hr/employees/${encodeURIComponent(employee.id)}/reset-code`,
      {}
    )
    if (status !== 200 || data.ok !== true) {
      resetError.value = typeof data.message === 'string' ? data.message : RESET_ERROR
      return
    }
    resetResult.value = {
      value: String(data.code ?? ''),
      expiresAt: data.expiresAt,
      employee: employeeLabel(employee),
    }
    resetEmployee.value = null
  } catch {
    resetError.value = RESET_ERROR
  } finally {
    resetBusy.value = false
  }
}

async function copyValue(value, label, where) {
  copiedIn.value = where
  try {
    await navigator.clipboard.writeText(value)
    copyNotice.value = `คัดลอก${label}แล้ว`
    copyFailed.value = false
  } catch {
    copyNotice.value = 'คัดลอกอัตโนมัติไม่สำเร็จ กรุณาคัดลอกด้วยตนเอง'
    copyFailed.value = true
  }
}

// Leaving or reloading the page clears the one-time values.
onBeforeUnmount(() => {
  initialResult.value = null
  resetResult.value = null
  initialError.value = ''
  resetError.value = ''
  copyNotice.value = ''
})
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 class="form-title">จัดการรหัสผ่านพนักงาน</h1>
          <p class="sub">
            ค่าที่สร้างจะแสดงเพียงครั้งเดียว เมื่อออกจากหน้านี้หรือโหลดใหม่จะไม่แสดงอีก
          </p>
        </div>
        <RouterLink to="/hr/employees/manage" class="back">← กลับไปจัดการข้อมูลพนักงาน</RouterLink>
      </div>

      <section class="card">
        <h2 class="card-title">1) รหัสผ่านเริ่มต้น (PIN 6 หลัก)</h2>
        <p class="card-sub">
          สำหรับพนักงานที่ยังไม่เคยตั้ง PIN · ระบบจะตั้งค่าบังคับให้เปลี่ยน PIN เมื่อเข้าใช้งานครั้งแรก
        </p>

        <EmployeePicker v-model="initialEmployee" label="พนักงาน" />

        <button
          type="button"
          class="form-btn form-btn--primary"
          :disabled="!initialEmployee || initialBusy"
          @click="issueInitialPin"
        >
          {{ initialBusy ? 'กำลังสร้าง…' : 'สร้างรหัสผ่านเริ่มต้น' }}
        </button>

        <p v-if="initialError" class="form-alert error" role="alert">{{ initialError }}</p>

        <div v-if="initialResult" class="result" role="status">
          <p class="result-label">PIN สำหรับ {{ initialResult.employee }}</p>
          <div class="value-row">
            <code class="value">{{ initialResult.value }}</code>
            <button
              type="button"
              class="form-btn copy"
              @click="copyValue(initialResult.value, ' PIN', 'initial')"
            >
              คัดลอก
            </button>
          </div>
          <p v-if="copyNotice && copiedIn === 'initial'" class="copied" :class="{ failed: copyFailed }" role="status">{{ copyNotice }}</p>
          <p class="warning">
            ค่านี้จะไม่แสดงอีก · กรุณาส่งให้พนักงานด้วยช่องทางที่ปลอดภัย และให้เปลี่ยน PIN ทันทีเมื่อเข้าใช้งาน
          </p>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">2) รหัสรีเซ็ต PIN (8 หลัก)</h2>
        <p class="card-sub">
          ใช้ได้ 24 ชั่วโมง และใช้ได้ครั้งเดียว · การสร้างรหัสใหม่จะทำให้รหัสเก่าของพนักงานคนนี้ใช้ไม่ได้ทันที
        </p>

        <EmployeePicker v-model="resetEmployee" label="พนักงาน" />

        <button
          type="button"
          class="form-btn form-btn--primary"
          :disabled="!resetEmployee || resetBusy"
          @click="issueResetCode"
        >
          {{ resetBusy ? 'กำลังสร้าง…' : 'สร้างรหัสรีเซ็ต' }}
        </button>

        <p v-if="resetError" class="form-alert error" role="alert">{{ resetError }}</p>

        <div v-if="resetResult" class="result" role="status">
          <p class="result-label">รหัสสำหรับ {{ resetResult.employee }}</p>
          <div class="value-row">
            <code class="value">{{ resetResult.value }}</code>
            <button
              type="button"
              class="form-btn copy"
              @click="copyValue(resetResult.value, 'รหัส', 'reset')"
            >
              คัดลอก
            </button>
          </div>
          <p v-if="copyNotice && copiedIn === 'reset'" class="copied" :class="{ failed: copyFailed }" role="status">{{ copyNotice }}</p>
          <p class="warning">
            ใช้ได้ถึง {{ formatExpiry(resetResult.expiresAt) }} · ใช้ได้ครั้งเดียว · ค่านี้จะไม่แสดงอีก
          </p>
        </div>
      </section>
    </main>
</template>

<style scoped>
.content {
  max-width: 820px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  align-items: flex-start;
  justify-content: space-between;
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
  margin: 0 0 4px;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
}

.back {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ink);
  font: 600 15px/1.4 'Prompt', sans-serif;
  text-underline-offset: 4px;
}

.card-sub {
  margin: 0 0 16px;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
}

.error {
  margin: 16px 0 0;
}

/* The one-time value: the one loud thing on the page while it is shown. */
.result {
  margin-top: 20px;
  padding: 16px;
  border: 1px solid var(--ink);
  border-radius: 14px;
  background: var(--paper-raised);
}

.result-label {
  margin: 0 0 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.value-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

.value {
  color: var(--ink);
  font: 600 28px/1.4 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.14em;
}

.copied {
  margin: 8px 0 0;
  font-size: 15px;
  font-weight: 600;
  color: #1c6b3f;
}

.copied.failed {
  color: #8a4b06;
}

.warning {
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 1.6;
  color: #8a4b06;
}

@media (max-width: 480px) {
  .card > .form-btn {
    width: 100%;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .result {
    animation: result-in var(--motion-hover) var(--motion-ease);
  }

  @keyframes result-in {
    from {
      opacity: 0;
      transform: translate3d(0, 12px, 0);
    }
  }
}
</style>
