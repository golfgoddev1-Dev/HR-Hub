<script setup>
import AppLoader from './AppLoader.vue'
import { computed, ref, watch } from 'vue'

import EmployeePicker from './EmployeePicker.vue'
import { putJson } from '../api.js'
import {
  SHIFT_LABEL_DUPLICATE,
  SHIFT_LABEL_MAX_LENGTH,
  SHIFT_LEADS_ADD_LABEL,
  SHIFT_LEADS_LIMIT,
  SHIFT_LEADS_SAVE_LABEL,
  SHIFT_LEAD_EMAIL_WARNING,
  hasDuplicateShiftLabels,
  normalizeShiftLabel,
  shiftLabelError,
  shiftLabelLength,
  shiftLeadEmployee,
  shiftLeadPayload,
  shiftLeadRowFromApi,
  shiftLeadsPath,
} from '../lib/shift-leads.js'

const props = defineProps({
  departmentId: { type: String, default: '' },
  departmentName: { type: String, default: '' },
})

const LOAD_ERROR = 'โหลดหัวหน้ากะไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'บันทึกไม่สำเร็จ กรุณาลองใหม่'
const SAVED_NOTICE = 'บันทึกหัวหน้ากะแล้ว'

const rows = ref([])
const loading = ref(false)
const saving = ref(false)
const errorMessage = ref('')
const notice = ref('')
const loadError = ref('')

const canAdd = computed(() => !saving.value && rows.value.length < SHIFT_LEADS_LIMIT)

const duplicateLabel = computed(() =>
  hasDuplicateShiftLabels(rows.value.map((row) => row.shiftLabel))
)

const canSave = computed(() => {
  if (saving.value) return false
  if (duplicateLabel.value) return false
  return rows.value.every(
    (row) => row.employee && shiftLabelError(row.shiftLabel) === '' && row.shiftLabel
  )
})

function rowFromApi(row) {
  return shiftLeadRowFromApi(row)
}

async function load() {
  rows.value = []
  errorMessage.value = ''
  notice.value = ''
  loadError.value = ''
  if (!props.departmentId) return

  loading.value = true
  try {
    const response = await fetch(shiftLeadsPath(props.departmentId), {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      loadError.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    rows.value = (Array.isArray(data.leads) ? data.leads : []).map(rowFromApi)
  } catch {
    loadError.value = LOAD_ERROR
  } finally {
    loading.value = false
  }
}

watch(
  () => props.departmentId,
  () => {
    load()
  },
  { immediate: true }
)

function addRow() {
  if (!canAdd.value) return
  errorMessage.value = ''
  notice.value = ''
  rows.value.push({ employee: null, shiftLabel: '' })
}

function removeRow(index) {
  rows.value.splice(index, 1)
  errorMessage.value = ''
  notice.value = ''
}

function selectEmployee(row, person) {
  row.employee = shiftLeadEmployee(person)
  errorMessage.value = ''
  notice.value = ''
}

function labelProblem(row) {
  if (duplicateLabel.value) return SHIFT_LABEL_DUPLICATE
  return shiftLabelError(row.shiftLabel)
}

async function save() {
  if (!canSave.value) {
    if (duplicateLabel.value) errorMessage.value = SHIFT_LABEL_DUPLICATE
    return
  }

  saving.value = true
  errorMessage.value = ''
  notice.value = ''
  loadError.value = ''

  try {
    const { status, data } = await putJson(shiftLeadsPath(props.departmentId), shiftLeadPayload(rows.value))
    if (status !== 200 || data.ok !== true) {
      // Keep exactly what the user typed; only the message changes.
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    rows.value = (Array.isArray(data.leads) ? data.leads : []).map(rowFromApi)
    notice.value = SAVED_NOTICE
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

function employeeLabel(row) {
  return row.employee?.fullName || ''
}

function labelCount(row) {
  return `${shiftLabelLength(row.shiftLabel)}/${SHIFT_LABEL_MAX_LENGTH}`
}
</script>

<template>
  <section class="card shift-card">
    <div class="card-head">
      <h2 class="card-title">หัวหน้ากะที่รับแจ้งทราบ</h2>
      <span class="limit-chip">{{ rows.length }}/{{ SHIFT_LEADS_LIMIT }}</span>
    </div>
    <p class="sub">
      {{ departmentName ? `แผนก ${departmentName} · ` : '' }}
      แจ้งเตือนอัตโนมัติเมื่อใบลาได้รับการอนุมัติหรือไม่อนุมัติ · ตั้งได้สูงสุด
      {{ SHIFT_LEADS_LIMIT }} คน
    </p>

    <AppLoader v-if="loading" label="กำลังโหลด…" />

    <template v-else>
      <p v-if="loadError" class="form-error">
        {{ loadError }}
        <button type="button" class="form-btn" @click="load">ลองใหม่</button>
      </p>

      <p v-if="rows.length === 0 && !loadError" class="form-hint">
        ยังไม่มีหัวหน้ากะสำหรับแผนกนี้
      </p>

      <div v-for="(row, index) in rows" :key="index" class="lead-row">
        <div class="lead-fields">
          <EmployeePicker
            :model-value="row.employee"
            :department-id="departmentId"
            active-only
            :label="`หัวหน้ากะคนที่ ${index + 1}`"
            placeholder="พิมพ์ชื่อหรือรหัสพนักงาน"
            @update:model-value="selectEmployee(row, $event)"
          />

          <label class="form-label" :for="`shift-label-${index}`">ชื่อกะ</label>
          <div class="label-line">
            <input
              :id="`shift-label-${index}`"
              v-model="row.shiftLabel"
              class="form-control label-input"
              type="text"
              :maxlength="SHIFT_LABEL_MAX_LENGTH"
              autocomplete="off"
              placeholder="เช่น กะ A, กะเช้า"
            />
            <span class="counter">{{ labelCount(row) }}</span>
          </div>
          <p v-if="row.shiftLabel && labelProblem(row)" class="form-error">
            {{ labelProblem(row) }}
          </p>

          <p v-if="row.employee && row.employee.hasEmail === false" class="form-hint warning">
            {{ SHIFT_LEAD_EMAIL_WARNING }}
          </p>
        </div>

        <div class="lead-actions">
          <button
            type="button"
            class="form-btn form-btn--danger"
            :disabled="saving"
            :aria-label="`ลบหัวหน้ากะคนที่ ${index + 1}`"
            @click="removeRow(index)"
          >
            ลบ
          </button>
        </div>
      </div>

      <p v-if="duplicateLabel" class="form-error">{{ SHIFT_LABEL_DUPLICATE }}</p>
      <p v-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>

      <div class="actions">
        <button type="button" class="form-btn" :disabled="!canAdd" @click="addRow">
          {{ SHIFT_LEADS_ADD_LABEL }}
        </button>
        <button type="button" class="form-btn form-btn--primary" :disabled="!canSave" @click="save">
          {{ saving ? 'กำลังบันทึก…' : SHIFT_LEADS_SAVE_LABEL }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.card {
  margin-bottom: 16px;
  padding: 20px;
  border-radius: 20px;
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}

.card-title {
  margin: 0;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
}

.limit-chip {
  padding: 3px 12px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  color: var(--ink);
  font: 600 14px/1.4 'IBM Plex Sans Thai', sans-serif;
  font-variant-numeric: tabular-nums;
}

.sub {
  margin: 4px 0 16px;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.lead-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  padding: 16px 0;
  border-top: 1px solid var(--line);
}

.lead-fields {
  min-width: 0;
}

.label-line {
  display: flex;
  gap: 8px;
  align-items: center;
}

.counter {
  flex: none;
  font-size: 13px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

/* Level with the field beside it, below that field's label. */
.lead-actions {
  padding-top: 31px;
}

.warning {
  color: #8a4b06;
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

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
}

@media (max-width: 480px) {
  .lead-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .lead-actions {
    padding-top: 0;
  }

  .lead-actions .form-btn,
  .actions .form-btn {
    width: 100%;
  }
}
</style>
