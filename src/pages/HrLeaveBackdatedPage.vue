<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import EmployeePicker from '../components/EmployeePicker.vue'
import { formatThaiDate } from '../lib/thai-date.js'
import { postJson } from '../api.js'
import { getCached } from '../lib/data-cache.js'
import {
  DATA_KEYS,
  SHARED_TTL_MS,
  errorTextOf,
  invalidateLeaveRequests,
  loaders,
} from '../lib/shared-data.js'
// Same rules module the Worker stores with, so the preview matches the saved row.
import {
  OT_VALUES,
  computeLeave,
  isDateString,
} from '../../worker/src/leave-rules.js'

const LOAD_ERROR = 'โหลดข้อมูลสำหรับคีย์ใบลาไม่สำเร็จ กรุณาลองใหม่'
const SUBMIT_ERROR = 'บันทึกใบลาไม่สำเร็จ กรุณาลองใหม่'

const loading = ref(true)
const loadError = ref('')
const submitting = ref(false)
const submitError = ref('')
const receipt = ref(null)
const receiptTitle = ref(null)

const types = ref([])
const shifts = ref([])
const holidaySet = ref(new Set())

const employee = ref(null)
const approver = ref(null)
const leaveTypeId = ref(null)
const shiftCode = ref('')
const startDate = ref('')
const endDate = ref('')
const otOption = ref('')
const otherDetail = ref('')
const reason = ref('')
const hasMedicalCertificate = ref(false)

const selectedType = computed(() => types.value.find((type) => type.id === leaveTypeId.value) ?? null)
const selectedShift = computed(() => shifts.value.find((shift) => shift.code === shiftCode.value) ?? null)
const isHalf = computed(() => selectedShift.value?.isHalf === true)
const isOther = computed(() => selectedType.value?.isOther === true)

const preview = computed(() => {
  if (!selectedType.value || !selectedShift.value) return null
  if (!isDateString(startDate.value)) return null
  const last = isHalf.value ? startDate.value : endDate.value || startDate.value
  if (!isDateString(last)) return null
  return computeLeave({
    startDate: startDate.value,
    endDate: last,
    shift: selectedShift.value,
    otOption: otOption.value,
    holidays: holidaySet.value,
  })
})


const canSubmit = computed(() => {
  if (submitting.value) return false
  if (!employee.value || !approver.value) return false
  if (employee.value.id === approver.value.id) return false
  if (!selectedType.value || !selectedShift.value) return false
  if (preview.value?.ok !== true) return false
  if (isOther.value && otherDetail.value.trim().length === 0) return false
  if (isHalf.value && !OT_VALUES.includes(otOption.value)) return false
  return true
})

watch(isHalf, (half) => {
  if (half) endDate.value = startDate.value
  if (!half) otOption.value = ''
})

watch(startDate, (value) => {
  if (isHalf.value) endDate.value = value
})

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    // Types, shifts and holidays: the same 30-minute lookups as the leave form.
    const data = await getCached(DATA_KEYS.hrCatalog, loaders.hrCatalog, {
      ttlMs: SHARED_TTL_MS,
    })

    types.value = Array.isArray(data.types) ? data.types : []
    shifts.value = Array.isArray(data.shifts) ? data.shifts : []
    holidaySet.value = new Set(Array.isArray(data.holidays) ? data.holidays : [])

    leaveTypeId.value = types.value[0]?.id ?? null
    const fullDay =
      shifts.value.find((shift) => shift.code === 'DAY_FULL') ??
      shifts.value.find((shift) => shift.isHalf !== true) ??
      shifts.value[0] ??
      null
    shiftCode.value = fullDay?.code ?? ''
  } catch (error) {
    loadError.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (!canSubmit.value) return
  submitting.value = true
  submitError.value = ''

  const payload = {
    employeeId: employee.value.id,
    approverId: approver.value.id,
    leaveTypeId: leaveTypeId.value,
    shiftCode: shiftCode.value,
    startDate: startDate.value,
    endDate: isHalf.value ? startDate.value : endDate.value || startDate.value,
    otherTypeDetail: isOther.value ? otherDetail.value.trim() : null,
    reason: reason.value.trim() || null,
    hasMedicalCertificate: hasMedicalCertificate.value,
  }
  if (isHalf.value) payload.otOption = otOption.value

  try {
    const { status, data } = await postJson('/api/leave/hr/requests', payload)
    if (status !== 201 || data.ok !== true) {
      submitError.value = typeof data.message === 'string' ? data.message : SUBMIT_ERROR
      return
    }
    receipt.value = data.request ?? {}
    // The form is replaced by its receipt, so focus and the view go to it.
    await nextTick()
    window.scrollTo({ top: 0 })
    receiptTitle.value?.focus({ preventScroll: true })
    // A backdated row appears in the HR list and the admin counts.
    invalidateLeaveRequests()
  } catch {
    submitError.value = SUBMIT_ERROR
  } finally {
    submitting.value = false
  }
}

function startOver() {
  receipt.value = null
  submitError.value = ''
  employee.value = null
  approver.value = null
  startDate.value = ''
  endDate.value = ''
  otOption.value = ''
  otherDetail.value = ''
  reason.value = ''
  hasMedicalCertificate.value = false
}

onMounted(load)
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 class="form-title">คีย์ใบลาย้อนหลัง</h1>
          <p class="sub">
            บันทึกแทนพนักงานเมื่อเลยกำหนด · ใบลาที่คีย์ย้อนหลังเป็น “อนุมัติแล้ว” ทันที
            และใช้กติกาคำนวณวันเดียวกับที่พนักงานยื่นเอง
          </p>
        </div>
        <RouterLink to="/hr/leave" class="back-link">← จัดการใบลา</RouterLink>
      </div>

      <AppLoader v-if="loading" label="กำลังโหลด…" />
      <p v-else-if="loadError" class="form-alert" role="alert">{{ loadError }}</p>

      <section v-else-if="receipt" class="card">
        <h2 ref="receiptTitle" class="card-title" tabindex="-1">บันทึกใบลาเรียบร้อย</h2>
        <p class="receipt-code">รหัสใบลา: {{ receipt.requestCode || '—' }}</p>
        <dl class="facts">
          <div class="fact"><dt>สถานะ</dt><dd>อนุมัติแล้ว (คีย์ย้อนหลัง)</dd></div>
          <div class="fact"><dt>จำนวนวัน</dt><dd>{{ receipt.days ?? '—' }}</dd></div>
          <div class="fact">
            <dt>กลับมาทำงาน</dt>
            <dd>{{ formatThaiDate(receipt.returnDate) }} {{ receipt.returnTime || '' }}</dd>
          </div>
          <div class="fact"><dt>เวลาเลิกงาน</dt><dd>{{ receipt.shiftEndOverride || '—' }}</dd></div>
        </dl>
        <div class="actions">
          <RouterLink to="/hr/leave" class="form-btn form-btn--primary">ดูรายการใบลา</RouterLink>
          <button type="button" class="form-btn" @click="startOver">คีย์อีกใบ</button>
        </div>
      </section>

      <section v-else class="card">
        <EmployeePicker v-model="employee" label="พนักงานที่ลา" />
        <EmployeePicker v-model="approver" label="ผู้อนุมัติ (ต้องไม่ใช่ผู้ลา)" active-only />

        <p v-if="employee && approver && employee.id === approver.id" class="form-error same-person" role="alert">
          ผู้อนุมัติต้องไม่ใช่ผู้ลาด้วยตนเอง
        </p>

        <div class="field">
          <label class="form-label" for="backdated-type">ประเภทการลา</label>
          <v-select
            id="backdated-type"
            :menu-props="{ contentClass: 'paper-menu' }"
            v-model="leaveTypeId"
            :items="types"
            item-title="name"
            item-value="id"
            variant="outlined"
            density="comfortable"
            hide-details
            no-data-text="ไม่พบประเภทการลา"
          />
        </div>

        <div v-if="isOther" class="field">
          <label class="form-label" for="backdated-other">ระบุประเภทการลาอื่น ๆ</label>
          <input id="backdated-other" v-model="otherDetail" class="form-control" type="text" maxlength="100" placeholder="เช่น ลาศึกษาต่อ" />
        </div>

        <div class="field">
          <label class="form-label" for="backdated-shift">กะการทำงาน</label>
          <v-select
            id="backdated-shift"
            :menu-props="{ contentClass: 'paper-menu' }"
            v-model="shiftCode"
            :items="shifts"
            item-title="label"
            item-value="code"
            variant="outlined"
            density="comfortable"
            hide-details
            no-data-text="ไม่พบกะการทำงาน"
          />
        </div>

        <div class="row">
          <div class="field">
            <label class="form-label" for="backdated-start">วันที่เริ่มลา</label>
            <input id="backdated-start" v-model="startDate" class="form-control" type="date" />
          </div>
          <div class="field">
            <label class="form-label" for="backdated-end">วันที่สิ้นสุด</label>
            <input
              id="backdated-end"
              v-model="endDate"
              class="form-control"
              type="date"
              :disabled="isHalf"
              :min="startDate || undefined"
            />
          </div>
        </div>

        <fieldset v-if="isHalf" class="field">
          <legend class="form-label">ใช้ OT หรือไม่</legend>
          <div class="chips">
            <label
              v-for="option in OT_VALUES"
              :key="option"
              class="chip"
              :class="{ 'chip-active': otOption === option }"
            >
              <input v-model="otOption" type="radio" name="hr-ot-option" :value="option" />
              <span>{{ option }}</span>
            </label>
          </div>
        </fieldset>

        <div class="field">
          <label class="form-label" for="backdated-reason">เหตุผล (ไม่บังคับ)</label>
          <textarea id="backdated-reason" v-model="reason" class="form-control textarea" rows="3" maxlength="1000" placeholder="ระบุเหตุผลสั้น ๆ"></textarea>
        </div>

        <div class="field">
          <label class="checkbox">
            <input v-model="hasMedicalCertificate" type="checkbox" />
            <span>มีใบรับรองแพทย์</span>
          </label>
          <p class="form-hint">
            ใบลาที่ย้อนหลังไม่ต้องแนบไฟล์ ระบบจะบันทึกเฉพาะว่ามีใบรับรองแพทย์
          </p>
        </div>

        <div class="preview" aria-live="polite">
          <template v-if="preview?.ok === true">
            <div class="preview-item">
              <span class="preview-label">จำนวนวัน</span>
              <span class="preview-value">{{ preview.days }}</span>
            </div>
            <div class="preview-item">
              <span class="preview-label">กลับมาทำงาน</span>
              <span class="preview-value">{{ formatThaiDate(preview.returnDate) }} {{ preview.returnTime }}</span>
            </div>
            <div class="preview-item">
              <span class="preview-label">เวลาเลิกงาน</span>
              <span class="preview-value">{{ preview.shiftEndOverride || '—' }}</span>
            </div>
            <div class="preview-item">
              <span class="preview-label">OT</span>
              <span class="preview-value">{{ preview.otOption }}</span>
            </div>
          </template>
          <p v-else-if="preview" class="form-error preview-error">{{ preview.message }}</p>
          <p v-else class="form-hint">เลือกพนักงาน ประเภทการลา และวันที่เพื่อดูผลคำนวณ</p>
        </div>

        <p v-if="submitError" class="form-alert" role="alert">{{ submitError }}</p>

        <button type="button" class="form-btn form-btn--primary submit" :disabled="!canSubmit" @click="submit">
          {{ submitting ? 'กำลังบันทึก…' : 'บันทึกใบลาย้อนหลัง' }}
        </button>
      </section>
    </main>
</template>

<style scoped>
.content {
  max-width: 760px;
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
  margin: 0 0 16px;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
}

.back-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ink);
  font: 600 15px/1.4 'Prompt', sans-serif;
  text-underline-offset: 4px;
}

.field {
  min-width: 0;
  margin: 0 0 20px;
  padding: 0;
  border: 0;
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 0 16px;
}

.same-person {
  margin: -8px 0 16px;
}

.textarea {
  resize: vertical;
}

.checkbox {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
  cursor: pointer;
}

.checkbox input {
  width: 22px;
  height: 22px;
  accent-color: var(--ink);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 18px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: var(--paper-raised);
  color: var(--ink);
  font-size: 16px;
  cursor: pointer;
}

.chip input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.chip:has(input:focus-visible) {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: var(--motion-focus-offset);
}

.chip-active {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

.preview,
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px 16px;
  margin: 0 0 20px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.preview-item {
  display: grid;
  gap: 2px;
}

.preview-label,
.fact dt {
  font-size: 14px;
  color: var(--ink-muted);
}

.preview-value,
.fact dd {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.preview-error,
.preview > .form-hint {
  grid-column: 1 / -1;
  margin: 0;
}

.submit {
  width: 100%;
}

.card-title:focus {
  outline: none;
}

.receipt-code {
  margin: -8px 0 16px;
  font: 600 15px/1.5 'IBM Plex Sans Thai', sans-serif;
  color: var(--ink-body);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

@media (prefers-reduced-motion: no-preference) {
  .chip {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }
}
</style>
