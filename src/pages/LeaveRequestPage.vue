<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { formatThaiDate, formatThaiDateRange } from '../lib/thai-date.js'
import { getCached } from '../lib/data-cache.js'
import {
  DATA_KEYS,
  SHARED_TTL_MS,
  errorTextOf,
  invalidateLeaveRequests,
  loaders,
} from '../lib/shared-data.js'
import { retentionNotice } from '../leave-certificate.js'
// The same pure rules module the Worker stores with, so the live preview can
// never disagree with the saved row.
import {
  MESSAGES,
  OT_VALUES,
  attachmentRequiredFor,
  computeLeave,
  isDateString,
} from '../../worker/src/leave-rules.js'

const LOAD_ERROR = 'โหลดข้อมูลสำหรับยื่นใบลาไม่สำเร็จ กรุณาลองใหม่'
const SUBMIT_ERROR = 'ยื่นใบลาไม่สำเร็จ กรุณาลองใหม่'
const REASON_MAX = 1000
const OTHER_MAX = 100

const loading = ref(true)
const loadError = ref('')
const submitting = ref(false)
const submitError = ref('')
const receipt = ref(null)

const types = ref([])
const shifts = ref([])
const holidaySet = ref(new Set())

const leaveTypeId = ref(null)
const shiftCode = ref('')
const startDate = ref('')
const endDate = ref('')
const otOption = ref('')
const otherDetail = ref('')
const reason = ref('')
const attachmentFile = ref(null)
const attachmentName = ref('')
// From leave_settings.certificate_retention_days, read on every load.
const retentionDays = ref(0)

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

const previewDays = computed(() => (preview.value?.ok === true ? preview.value.days : null))
const needsAttachment = computed(
  () => previewDays.value !== null && attachmentRequiredFor(selectedType.value, previewDays.value)
)
// Shown under the field it is about, never only beside the button.
const otError = computed(() => (preview.value?.message === MESSAGES.otRequired ? preview.value.message : ''))
const dateError = computed(() =>
  preview.value?.ok === false && !otError.value ? preview.value.message : ''
)
const otherTooLong = computed(() => Array.from(otherDetail.value.trim()).length > OTHER_MAX)

const canSubmit = computed(() => {
  if (submitting.value) return false
  if (!selectedType.value || !selectedShift.value) return false
  if (preview.value?.ok !== true) return false
  if (isOther.value && (otherDetail.value.trim().length === 0 || otherTooLong.value)) return false
  if (isHalf.value && !OT_VALUES.includes(otOption.value)) return false
  if (needsAttachment.value && !attachmentFile.value) return false
  return true
})

// A half day is always one date, so the end field follows the start field.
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
    // Lookups shared with the HR form and the calendar: one read per 30 minutes.
    const [typesData, shiftsData, holidaysData] = await Promise.all([
      getCached(DATA_KEYS.leaveTypes, loaders.leaveTypes, { ttlMs: SHARED_TTL_MS }),
      getCached(DATA_KEYS.leaveShifts, loaders.leaveShifts, { ttlMs: SHARED_TTL_MS }),
      getCached(DATA_KEYS.leaveHolidays, loaders.leaveHolidays(), { ttlMs: SHARED_TTL_MS }),
    ])

    types.value = Array.isArray(typesData.types) ? typesData.types : []
    shifts.value = Array.isArray(shiftsData.shifts) ? shiftsData.shifts : []
    retentionDays.value = Number(typesData.certificateRetentionDays) || 0
    // Holidays are required: without them the day count would be wrong, so the
    // form refuses to calculate (the Worker refuses too).
    holidaySet.value = new Set(Array.isArray(holidaysData.dates) ? holidaysData.dates : [])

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

  // Multipart, because the certificate is uploaded with the same request. The
  // browser sets the boundary, so Content-Type is not set by hand.
  const form = new FormData()
  form.append('leaveTypeId', leaveTypeId.value ?? '')
  form.append('shiftCode', shiftCode.value)
  form.append('startDate', startDate.value)
  form.append('endDate', isHalf.value ? startDate.value : endDate.value || startDate.value)
  if (isOther.value) form.append('otherTypeDetail', otherDetail.value.trim())
  const trimmedReason = reason.value.trim()
  if (trimmedReason.length > 0) form.append('reason', trimmedReason)
  if (isHalf.value) form.append('otOption', otOption.value)
  if (attachmentFile.value) form.append('certificate', attachmentFile.value)

  try {
    const response = await fetch('/api/leave/requests', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    })
    const data = await response.json().catch(() => ({}))
    if (response.status !== 201 || data.ok !== true) {
      submitError.value = typeof data.message === 'string' ? data.message : SUBMIT_ERROR
      return
    }
    receipt.value = data.request ?? {}
    // The new row belongs in “ใบลาของฉัน”, the dock count and the HR list.
    invalidateLeaveRequests()
  } catch {
    submitError.value = SUBMIT_ERROR
  } finally {
    submitting.value = false
  }
}

function onFileChange(event) {
  const file = event?.target?.files?.[0] ?? null
  attachmentFile.value = file
  attachmentName.value = file?.name ?? ''
}

function startOver() {
  receipt.value = null
  submitError.value = ''
  startDate.value = ''
  endDate.value = ''
  otOption.value = ''
  otherDetail.value = ''
  reason.value = ''
  attachmentFile.value = null
  attachmentName.value = ''
}

onMounted(load)
</script>

<template>
    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 class="form-title">ยื่นใบลา</h1>
          <p class="sub">
            ระบบคำนวณวันทำการ (จันทร์–เสาร์ ไม่นับวันอาทิตย์และวันหยุด) และวันกลับมาทำงานให้อัตโนมัติ
          </p>
        </div>
        <RouterLink to="/leave" class="back-link">← ใบลาของฉัน</RouterLink>
      </div>

      <AppLoader v-if="loading" label="กำลังโหลด…" />

      <v-alert v-else-if="loadError" type="error" variant="tonal">{{ loadError }}</v-alert>

      <section v-else-if="receipt" class="card receipt" role="status">
        <h2 class="receipt-title">ยื่นใบลาเรียบร้อย</h2>
        <p class="receipt-code">รหัสใบลา: {{ receipt.requestCode || '—' }}</p>
        <dl class="facts">
          <div class="fact">
            <dt>ประเภท</dt>
            <dd>{{ receipt.leaveTypeName || '—' }}</dd>
          </div>
          <div class="fact">
            <dt>ช่วงวันที่</dt>
            <dd>
              {{ formatThaiDateRange(receipt.startDate, receipt.endDate) }}
            </dd>
          </div>
          <div class="fact">
            <dt>จำนวนวัน</dt>
            <dd>{{ receipt.days }}</dd>
          </div>
          <div class="fact">
            <dt>กลับมาทำงาน</dt>
            <dd>{{ formatThaiDate(receipt.returnDate) }} {{ receipt.returnTime || '' }}</dd>
          </div>
        </dl>
        <p class="receipt-note">รอผู้อนุมัติตรวจสอบ สถานะจะแสดงในหน้า “ใบลาของฉัน”</p>
        <div class="actions">
          <RouterLink to="/leave" class="form-btn form-btn--primary">ดูรายการใบลา</RouterLink>
          <button type="button" class="form-btn" @click="startOver">ยื่นอีกใบ</button>
        </div>
      </section>

      <div v-else class="desk">
      <section class="card" aria-label="รายละเอียดการลา">
        <div class="form-field">
          <label class="form-label" for="leave-type">ประเภทการลา</label>
          <v-select
            id="leave-type"
            v-model="leaveTypeId"
            :items="types"
            item-title="name"
            item-value="id"
            variant="outlined"
            density="comfortable"
            hide-details
            no-data-text="ไม่พบประเภทการลา"
            :menu-props="{ contentClass: 'paper-menu' }"
          />
        </div>

        <div v-if="isOther" class="form-field">
          <label class="form-label" for="other-detail">ระบุประเภทการลาอื่น ๆ</label>
          <input
            id="other-detail"
            v-model="otherDetail"
            class="form-control"
            type="text"
            :maxlength="OTHER_MAX"
            placeholder="เช่น ลาศึกษาต่อ"
          />
          <p class="form-hint form-hint--end">{{ otherDetail.length }}/{{ OTHER_MAX }}</p>
        </div>

        <div class="form-field">
          <label class="form-label" for="shift">กะการทำงาน</label>
          <v-select
            id="shift"
            v-model="shiftCode"
            :items="shifts"
            item-title="label"
            item-value="code"
            variant="outlined"
            density="comfortable"
            hide-details
            no-data-text="ไม่พบกะการทำงาน"
            :menu-props="{ contentClass: 'paper-menu' }"
          />
        </div>

        <div class="row">
          <div class="form-field">
            <label class="form-label" for="start-date">วันที่เริ่มลา</label>
            <input
              id="start-date"
              v-model="startDate"
              class="form-control"
              type="date"
              :aria-invalid="dateError ? 'true' : undefined"
              :aria-describedby="dateError ? 'date-error' : undefined"
            />
          </div>
          <div class="form-field">
            <label class="form-label" for="end-date">วันที่สิ้นสุด</label>
            <input
              id="end-date"
              v-model="endDate"
              class="form-control"
              type="date"
              :disabled="isHalf"
              :min="startDate || undefined"
              :aria-invalid="dateError ? 'true' : undefined"
              :aria-describedby="dateError ? 'date-error' : undefined"
            />
          </div>
        </div>
        <p v-if="dateError" id="date-error" class="form-error date-error" role="alert">{{ dateError }}</p>

        <fieldset
          v-if="isHalf"
          class="form-field"
          :aria-describedby="otError ? 'ot-error' : undefined"
        >
          <legend class="form-label">ใช้ OT หรือไม่</legend>
          <div class="chips">
            <label
              v-for="option in OT_VALUES"
              :key="option"
              class="chip"
              :class="{ 'chip-active': otOption === option }"
            >
              <input v-model="otOption" type="radio" name="ot-option" :value="option" />
              <span>{{ option }}</span>
            </label>
          </div>
          <p v-if="otError" id="ot-error" class="form-error">{{ otError }}</p>
        </fieldset>

        <div class="form-field">
          <label class="form-label" for="reason">เหตุผล (ไม่บังคับ)</label>
          <textarea
            id="reason"
            v-model="reason"
            class="form-control textarea"
            rows="3"
            :maxlength="REASON_MAX"
            placeholder="ระบุเหตุผลสั้น ๆ"
          ></textarea>
          <p class="form-hint form-hint--end">{{ reason.length }}/{{ REASON_MAX }}</p>
        </div>

        <div v-if="needsAttachment" class="form-field">
          <label class="form-label" for="attachment">
            ใบรับรองแพทย์ (JPG, PNG หรือ PDF ไม่เกิน 10 MB)
          </label>
          <input
            id="attachment"
            class="form-control"
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            @change="onFileChange"
          />
          <p v-if="attachmentName" class="form-hint">เลือกไฟล์: {{ attachmentName }}</p>
          <p v-else class="form-hint">การลาครั้งนี้ต้องแนบใบรับรองแพทย์</p>
          <p v-if="retentionDays > 0" class="form-hint">{{ retentionNotice(retentionDays) }}</p>
        </div>

      </section>

      <!-- The page's one bold element: the slip fills in as the form is answered,
           so the result is read before it is sent. -->
      <section class="slip" aria-labelledby="slip-title">
        <h2 id="slip-title" class="slip-title">สรุปใบลา</h2>
        <div class="slip-result" aria-live="polite">
          <template v-if="preview?.ok === true">
            <p class="slip-days"><span class="slip-number">{{ preview.days }}</span> วัน</p>
            <dl class="slip-facts">
              <div class="slip-fact">
                <dt>กลับมาทำงาน</dt>
                <dd>{{ formatThaiDate(preview.returnDate) }} {{ preview.returnTime }}</dd>
              </div>
              <div class="slip-fact">
                <dt>เวลาเลิกงาน</dt>
                <dd>{{ preview.shiftEndOverride || '—' }}</dd>
              </div>
              <div class="slip-fact">
                <dt>OT</dt>
                <dd>{{ preview.otOption }}</dd>
              </div>
            </dl>
          </template>
          <p v-else-if="preview" class="slip-empty">แก้ข้อมูลที่แจ้งไว้ใต้ช่องกรอก แล้วระบบจะคำนวณให้</p>
          <p v-else class="slip-empty">เลือกประเภทการลาและวันที่เพื่อดูผลคำนวณ</p>
        </div>

        <p v-if="submitError" class="form-alert slip-alert" role="alert">{{ submitError }}</p>

        <!-- From Uiverse.io by adamgiebl - https://uiverse.io/adamgiebl/smart-moth-68
             MIT License, Copyright (c) adamgiebl (Adam Giebl) -->
        <button type="button" class="submit-btn" :disabled="!canSubmit" @click="submit">
          <span class="submit-icon">
            <span class="submit-fly">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                <path fill="none" d="M0 0h24v24H0z"></path>
                <path
                  fill="currentColor"
                  d="M1.946 9.315c-.522-.174-.527-.455.01-.634l19.087-6.362c.529-.176.832.12.684.638l-5.454 19.086c-.15.529-.455.547-.679.045L12 14l6-8-8 6-8.054-2.685z"
                ></path>
              </svg>
            </span>
          </span>
          <span class="submit-label">{{ submitting ? 'กำลังบันทึก…' : 'ยืนยันการยื่นใบลา' }}</span>
        </button>
      </section>
      </div>
    </main>
</template>

<style scoped>
/* Palette, fields and buttons come from src/styles.css; this file owns only the
   composition: the form on paper, the answer on an ink slip beside it. */
.content {
  max-width: 1040px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 20px;
}

.sub {
  margin: 4px 0 0;
  max-width: 60ch;
  font-size: 16px;
  color: var(--ink-body);
  line-height: 1.6;
}

.back-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 4px;
}

.desk {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
}

@media (min-width: 900px) {
  .desk {
    grid-template-columns: minmax(0, 1fr) 340px;
    align-items: start;
  }

  .slip {
    position: sticky;
    top: 20px;
  }
}

.card {
  min-width: 0;
  padding: 24px;
  border-radius: 20px;
}

.card > .form-field:last-child {
  margin-bottom: 0;
}

.row {
  display: grid;
  gap: 0 16px;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
}

.date-error {
  margin: -12px 0 20px;
}

.textarea {
  resize: vertical;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 20px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: var(--paper-raised);
  font-size: 16px;
  font-weight: 500;
  color: var(--ink);
  cursor: pointer;
}

.chip input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.chip:focus-within {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: var(--motion-focus-offset);
}

.chip-active {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

/* Opaque ink, so its text never depends on the scene. The focus ring turns to
   paper here: an ink ring would vanish. */
.slip {
  --motion-focus: var(--on-ink);
  min-width: 0;
  padding: 24px;
  border-radius: 20px;
  background: var(--ink);
  color: var(--on-ink);
  box-shadow: var(--paper-shadow);
}

.slip-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
}

.slip-days {
  margin: 12px 0 16px;
  font-size: 18px;
}

.slip-number {
  font: 600 64px/1.15 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-variant-numeric: tabular-nums;
}

.slip-facts {
  margin: 0;
}

.slip-fact {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
  padding: 10px 0;
  border-top: 1px solid rgba(250, 246, 244, 0.24);
  line-height: 1.5;
}

.slip-fact dt {
  font-size: 14px;
  color: #d9d0cc;
}

.slip-fact dd {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.slip-empty {
  margin: 12px 0 0;
  font-size: 16px;
  line-height: 1.6;
  color: #d9d0cc;
}

.slip-alert {
  margin: 16px 0 0;
}

/* From Uiverse.io by adamgiebl - https://uiverse.io/adamgiebl/smart-moth-68
   MIT License, Copyright (c) adamgiebl (Adam Giebl)
   Adapted: ink on the paper pill, transform-only motion, hover for
   precise pointers only, no motion for reduced-motion visitors. */
.submit-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  margin-top: 20px;
  min-height: 48px;
  padding: 12px 24px;
  border: 0;
  border-radius: 999px;
  overflow: hidden;
  background: var(--on-ink);
  color: var(--ink);
  font-family: 'Prompt', 'Sarabun', sans-serif;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.submit-btn:disabled {
  background: #4a4543;
  color: #d9d0cc;
  cursor: not-allowed;
}

.submit-icon,
.submit-fly,
.submit-label {
  display: block;
}

.submit-icon svg {
  display: block;
  transform-origin: center center;
}

@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .submit-label,
  .submit-icon svg {
    transition: transform 0.3s ease-in-out;
  }

  .submit-btn:not(:disabled):hover .submit-fly {
    /* Finite (3.6s), not infinite: the repo allows no steady loop on a control. */
    animation: submit-fly 0.6s ease-in-out 6 alternate;
  }

  .submit-btn:not(:disabled):hover .submit-icon svg {
    transform: translateX(1.2em) rotate(45deg) scale(1.1);
  }

  .submit-btn:not(:disabled):hover .submit-label {
    transform: translateX(3em);
  }
}

@keyframes submit-fly {
  from {
    transform: translateY(0.1em);
  }

  to {
    transform: translateY(-0.1em);
  }
}

.receipt-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--ink);
}

.receipt-code {
  margin: 6px 0 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 15px;
  color: var(--ink-muted);
}

.facts {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  margin: 20px 0 0;
  padding: 16px 0;
  border-block: 1px solid var(--line);
}

.fact dt {
  font-size: 14px;
  color: var(--ink-muted);
}

.fact dd {
  margin: 2px 0 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.receipt-note {
  margin: 16px 0 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
}

@media (max-width: 599px) {
  .content {
    padding: 20px 0 56px;
  }

  .card,
  .slip {
    padding: 18px;
  }

  .actions .form-btn {
    width: 100%;
  }
}
</style>
