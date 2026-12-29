<script setup>
// Registrant list for the meeting controller. Read-only: it consumes the
// existing Worker GET endpoints (dashboard summary for the cycle picker and
// status labels, dashboard registrants for the rows) and never writes.
import { computed, nextTick, ref, watch } from 'vue'

import { postJson } from '../api.js'
import FormDialog from '../components/FormDialog.vue'

const LOAD_ERROR_MESSAGE = 'ไม่สามารถโหลดรายชื่อผู้ลงทะเบียนได้ กรุณาลองใหม่'
const EMPTY_MESSAGE = 'ยังไม่มีผู้ลงทะเบียนในรอบนี้'
const EMPTY_FILTER_MESSAGE = 'ไม่มีรายชื่อในสถานะนี้'
const DASH = '-'
const ALL_FILTER = 'ทั้งหมด'

// Status label -> stored code (the same four values as server/attendance-status.js).
// The page only ever sends codes; the server validates them again.
const STATUS_CODE_BY_LABEL = {
  เข้าร่วมประชุม: 'attended',
  ไม่เข้าร่วม: 'not_attended',
  ติดงานด่วน: 'urgent_busy',
  ลาประชุม: 'leave',
}
const REASON_STATUS_CODES = ['urgent_busy', 'leave']
// Only urgent_busy makes the reason mandatory; leave keeps it optional.
const REASON_REQUIRED_STATUS_CODES = ['urgent_busy']
const LEAVE_CODE = 'leave'
const SHIFT_VALUES = ['กะ A', 'กะ B']
const REASON_MAX_LENGTH = 200
const SAVE_ERROR_MESSAGE = 'ไม่สามารถบันทึกสถานะได้ กรุณาลองใหม่'
const SAVED_MESSAGE = 'บันทึกสถานะแล้ว'
const CLOSE_ERROR_MESSAGE = 'ไม่สามารถปิดรอบได้ กรุณาลองใหม่'
const DELETE_ERROR_MESSAGE = 'ลบรายการไม่สำเร็จ กรุณาลองใหม่'
const DELETED_MESSAGE = 'ลบรายการแล้ว'
// A monthly month can hold two sessions: the older row then stays on the list.
const DELETED_LATEST_MESSAGE = 'ลบรายการล่าสุดแล้ว คนนี้ยังมีรายการก่อนหน้าในรอบเดือนนี้'

// Same tab labels as the dashboard page.
const TABS = [
  { code: 'sup', label: 'ประชุมหัวหน้างาน' },
  { code: 'monthly', label: 'ประชุม Monthly' },
]

// Status label -> tone, mirroring the dashboard page. The labels themselves
// always come from the Worker (STATUS_LABELS) so the order cannot drift.
const STATUS_TONE = {
  เข้าร่วมประชุม: 'ok',
  ไม่เข้าร่วม: 'muted',
  ติดงานด่วน: 'warn',
  ลาประชุม: 'info',
}

const code = ref('sup')
const cycle = ref('')
const filter = ref(ALL_FILTER)

const summary = ref({ statuses: [], options: [], currentKey: '', todayKey: '', rosterCount: 0 })
const loading = ref(true)
const errorMessage = ref('')
const items = ref([])
const total = ref(0)
const cycleLabel = ref('')
const notice = ref('')
const editOpen = ref(false)
const editItem = ref(null)
const editStatus = ref('')
const editShift = ref('')
const editReason = ref('')
const editError = ref('')
const saving = ref(false)
const overview = ref(null)
const closeOpen = ref(false)
const closeError = ref('')
const closing = ref(false)
const deleteItem = ref(null)
const deleteError = ref('')
const deleting = ref(false)
const noticeText = ref(null)

let requestSeq = 0

const filters = computed(() => [ALL_FILTER, ...summary.value.statuses])

const counts = computed(() => {
  const result = {}
  for (const item of items.value) {
    const key = typeof item.status === 'string' ? item.status : DASH
    result[key] = (result[key] ?? 0) + 1
  }
  return result
})

const filteredItems = computed(() => {
  if (filter.value === ALL_FILTER) return items.value
  return items.value.filter((item) => item.status === filter.value)
})

const todayKey = computed(() => summary.value.todayKey || '')

// Only the cycle happening today can still be before its cutoff; any older cycle
// is closable in the UI and the server checks the same rule again.
const isCurrentCycle = computed(() => {
  if (!cycle.value || !todayKey.value) return false
  return code.value === 'sup'
    ? cycle.value === todayKey.value
    : cycle.value === todayKey.value.slice(0, 7)
})

// phase 'closed' from the overview endpoint means the session cutoff passed.
const closeBlockReason = computed(() => {
  if (!cycle.value) return 'ยังไม่ได้เลือกรอบประชุม'
  if (!isCurrentCycle.value) return ''
  if (overview.value?.phase === 'closed') return ''
  const at = overview.value?.cutoffTime ?? ''
  return at ? `ยังไม่ถึงเวลาปิดลงทะเบียน (ปิดรับ ${at} น.)` : 'ยังไม่ถึงเวลาปิดลงทะเบียน'
})

const closeDisabled = computed(
  () => closing.value || loading.value || !cycle.value || closeBlockReason.value !== '',
)

const closeCount = computed(() => {
  const roster = Number(summary.value.rosterCount) || 0
  return Math.max(roster - items.value.length, 0)
})

function toneOfStatus(label) {
  return STATUS_TONE[label] ?? 'muted'
}

const editCode = computed(() => STATUS_CODE_BY_LABEL[editStatus.value] ?? '')
const editNeedsReason = computed(() => REASON_STATUS_CODES.includes(editCode.value))
const editNeedsShift = computed(() => editCode.value === LEAVE_CODE)
const editNeedsReasonRequired = computed(() => REASON_REQUIRED_STATUS_CODES.includes(editCode.value))

const editCanSave = computed(() => {
  if (saving.value) return false
  if (!editItem.value?.employeeId || !editCode.value || !cycle.value) return false
  if (editNeedsShift.value && !SHIFT_VALUES.includes(editShift.value)) return false
  if (editNeedsReason.value && editReason.value.trim().length > REASON_MAX_LENGTH) return false
  if (editNeedsReasonRequired.value && editReason.value.trim().length === 0) return false
  return true
})

// The stored reason of the old row is never requested or shown here: it stays
// behind the PIN-gated dashboard route. Only the new reason is sent back.
function openEdit(item) {
  editItem.value = item
  editStatus.value = STATUS_CODE_BY_LABEL[item.status] ? item.status : ''
  editShift.value = SHIFT_VALUES.includes(item.shift) ? item.shift : ''
  editReason.value = ''
  editError.value = ''
  notice.value = ''
  editOpen.value = true
}

// Changing the status drops whatever the new status does not use, so a shift
// picked for one status can never carry over into another status' reason box.
watch(editStatus, () => {
  if (!editNeedsShift.value) editShift.value = ''
  if (!editNeedsReason.value) editReason.value = ''
})

function closeEdit() {
  if (saving.value) return
  editOpen.value = false
  editItem.value = null
}

async function saveEdit() {
  if (!editCanSave.value) return
  const target = editItem.value
  const body = {
    code: code.value,
    cycle: cycle.value,
    employeeId: target.employeeId,
    statusCode: editCode.value,
  }
  if (editNeedsShift.value) body.shift = editShift.value
  if (editNeedsReason.value) body.reason = editReason.value.trim()

  saving.value = true
  editError.value = ''
  try {
    const { status, data } = await postJson('/api/meeting/dashboard/attendance-status', body)
    if (status !== 200 || data.ok !== true) {
      editError.value = serverMessage(data, SAVE_ERROR_MESSAGE)
      return
    }
    editOpen.value = false
    editItem.value = null
    const seq = ++requestSeq
    errorMessage.value = ''
    await loadRegistrants(seq, cycle.value)
    notice.value = SAVED_MESSAGE
  } catch {
    editError.value = SAVE_ERROR_MESSAGE
  } finally {
    saving.value = false
  }
}

// Removing a row lets the person register again while the window is open; the
// Worker resolves the row from code + cycle + employeeId and audits it.
function openDelete(item) {
  deleteItem.value = item
  deleteError.value = ''
  notice.value = ''
}

function cancelDelete() {
  deleteItem.value = null
}

async function confirmDelete() {
  const target = deleteItem.value
  if (deleting.value || !target?.employeeId || !cycle.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    const { status, data } = await postJson('/api/meeting/dashboard/attendance-delete', {
      code: code.value,
      cycle: cycle.value,
      employeeId: target.employeeId,
    })
    if (status !== 200 || data.ok !== true) {
      deleteError.value = serverMessage(data, DELETE_ERROR_MESSAGE)
      return
    }
    deleteItem.value = null
    const seq = ++requestSeq
    errorMessage.value = ''
    await loadRegistrants(seq, cycle.value)
    const stillListed = items.value.some((item) => item.employeeId === target.employeeId)
    notice.value = stillListed ? DELETED_LATEST_MESSAGE : DELETED_MESSAGE
    // The row that opened the dialog is gone, so its message takes the focus.
    await nextTick()
    if (!stillListed) noticeText.value?.focus({ preventScroll: true })
  } catch {
    deleteError.value = DELETE_ERROR_MESSAGE
  } finally {
    deleting.value = false
  }
}

function serverMessage(data, fallback) {
  if (typeof data?.message === 'string' && data.message.length > 0) return data.message
  if (typeof data?.error === 'string' && data.error.length > 0) return data.error
  return fallback
}

async function loadOverview(seq) {
  try {
    const { ok, data } = await requestJson('/api/meeting/overview')
    if (seq !== requestSeq || !ok || data.ok !== true) {
      overview.value = null
      return
    }
    const info = data.today && typeof data.today === 'object' ? data.today[code.value] : null
    overview.value = info
      ? {
          hasSession: info.hasSession === true,
          phase: typeof info.phase === 'string' ? info.phase : '',
          cutoffTime: typeof info.cutoffTime === 'string' ? info.cutoffTime : '',
        }
      : null
  } catch {
    overview.value = null
  }
}

function openClose() {
  if (closeDisabled.value) return
  closeError.value = ''
  notice.value = ''
  closeOpen.value = true
}

function cancelClose() {
  if (closing.value) return
  closeOpen.value = false
}

async function confirmClose() {
  if (closing.value || !cycle.value) return
  closing.value = true
  closeError.value = ''
  try {
    const { status, data } = await postJson('/api/meeting/dashboard/close-cycle', {
      code: code.value,
      cycle: cycle.value,
    })
    if (status !== 200 || data.ok !== true) {
      closeError.value = serverMessage(data, CLOSE_ERROR_MESSAGE)
      return
    }
    const inserted = Number.isFinite(Number(data.inserted)) ? Number(data.inserted) : 0
    closeOpen.value = false
    const seq = ++requestSeq
    errorMessage.value = ''
    await loadRegistrants(seq, cycle.value)
    notice.value = `ตัดสถานะแล้ว ${inserted} คน`
    await nextTick()
    noticeText.value?.focus({ preventScroll: true })
  } catch {
    closeError.value = CLOSE_ERROR_MESSAGE
  } finally {
    closing.value = false
  }
}

async function requestJson(url) {
  const response = await fetch(url, {
    method: 'GET',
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

function resetRegistrants() {
  items.value = []
  total.value = 0
  cycleLabel.value = ''
  notice.value = ''
}

async function loadRegistrants(seq, cycleKey) {
  const params = new URLSearchParams({ code: code.value, cycle: cycleKey })
  try {
    const { ok, data } = await requestJson(
      `/api/meeting/dashboard/registrants?${params.toString()}`,
    )
    if (seq !== requestSeq) return
    if (!ok || data.ok !== true) {
      resetRegistrants()
      errorMessage.value = serverMessage(data, LOAD_ERROR_MESSAGE)
      return
    }
    items.value = Array.isArray(data.items) ? data.items : []
    total.value = Number.isFinite(data.total) ? data.total : items.value.length
    cycleLabel.value = typeof data.cycle?.label === 'string' ? data.cycle.label : ''
  } catch {
    if (seq !== requestSeq) return
    resetRegistrants()
    errorMessage.value = LOAD_ERROR_MESSAGE
  }
}

async function loadPage() {
  const seq = ++requestSeq
  loading.value = true
  errorMessage.value = ''
  filter.value = ALL_FILTER
  resetRegistrants()

  try {
    const params = new URLSearchParams({ code: code.value })
    const { ok, data } = await requestJson(`/api/meeting/dashboard?${params.toString()}`)
    if (seq !== requestSeq) return
    if (!ok || data.ok !== true) {
      errorMessage.value = serverMessage(data, LOAD_ERROR_MESSAGE)
      return
    }

    const statuses = Array.isArray(data.statuses) ? data.statuses : []
    const options = Array.isArray(data.history?.options) ? data.history.options : []
    const currentKey = typeof data.current?.key === 'string' ? data.current.key : ''
    summary.value = {
      statuses,
      options,
      currentKey,
      todayKey: typeof data.todayKey === 'string' ? data.todayKey : '',
      rosterCount: Number.isFinite(data.rosterCount) ? data.rosterCount : 0,
    }

    const keys = options.map((option) => option.key)
    const nextCycle = keys.includes(cycle.value)
      ? cycle.value
      : currentKey || keys[keys.length - 1] || ''
    cycle.value = nextCycle

    await loadOverview(seq)
    if (nextCycle) await loadRegistrants(seq, nextCycle)
  } catch {
    if (seq !== requestSeq) return
    errorMessage.value = LOAD_ERROR_MESSAGE
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function selectCode(nextCode) {
  if (code.value === nextCode || loading.value) return
  code.value = nextCode
  cycle.value = ''
  await loadPage()
}

async function selectCycle(event) {
  cycle.value = event.target.value
  const seq = ++requestSeq
  loading.value = true
  errorMessage.value = ''
  filter.value = ALL_FILTER
  resetRegistrants()
  if (cycle.value) await loadRegistrants(seq, cycle.value)
  if (seq === requestSeq) loading.value = false
}

loadPage()
</script>

<template>
  <main class="page-main paper-page">
    <RouterLink to="/meeting/controller" class="back-link">
      <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      กลับหน้าหลัก
    </RouterLink>

    <div class="page-head">
      <h1 class="form-title">ผู้เข้าร่วมและรายชื่อลงทะเบียน</h1>
      <p class="sub">รายชื่อพนักงานที่ลงทะเบียนไว้ในแต่ละรอบประชุม</p>
    </div>

    <section class="card">
      <div class="tab-row" role="group" aria-label="เลือกประเภทการประชุม">
        <button
          v-for="tab in TABS"
          :key="tab.code"
          type="button"
          class="tab"
          :class="{ 'tab-active': code === tab.code }"
          :aria-pressed="code === tab.code"
          @click="selectCode(tab.code)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div class="controls">
        <label class="field">
          <span class="form-label">รอบประชุม</span>
          <select
            class="form-control"
            :value="cycle"
            :disabled="summary.options.length === 0"
            @change="selectCycle"
          >
            <option v-for="option in summary.options" :key="option.key" :value="option.key">
              {{ option.label }}
            </option>
          </select>
        </label>

        <span v-if="cycleLabel" class="count-tag">{{ cycleLabel }}</span>

        <div class="close-row">
          <button
            type="button"
            class="form-btn form-btn--danger close-btn"
            :disabled="closeDisabled"
            @click="openClose"
          >
            ปิดรอบ: ตัดคนที่ยังไม่ลงทะเบียนเป็นไม่เข้าร่วม
          </button>
          <span v-if="closeBlockReason" class="gate-note">{{ closeBlockReason }}</span>
        </div>
      </div>

      <div class="chips" role="group" aria-label="กรองตามสถานะ">
        <button
          v-for="status in filters"
          :key="status"
          type="button"
          class="chip"
          :class="{ 'chip-active': filter === status }"
          :aria-pressed="filter === status"
          @click="filter = status"
        >
          {{ status }}
          <span v-if="status !== ALL_FILTER" class="chip-count">
            {{ counts[status] ?? 0 }}
          </span>
        </button>
      </div>

      <SkeletonList v-if="loading" :rows="5" />

      <p v-else-if="errorMessage" class="form-alert load-error" role="alert">{{ errorMessage }}</p>

      <p v-else-if="total === 0" class="empty-text">{{ EMPTY_MESSAGE }}</p>

      <p v-else-if="filteredItems.length === 0" class="empty-text">{{ EMPTY_FILTER_MESSAGE }}</p>

      <div v-else class="table-scroll">
        <table class="table">
          <thead>
            <tr>
              <th scope="col">ชื่อ-นามสกุล</th>
              <th scope="col">รหัสพนักงาน</th>
              <th scope="col">แผนก</th>
              <th scope="col">สถานะ</th>
              <th scope="col">จัดการ</th>
              <th scope="col">เวลาลงทะเบียน</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in filteredItems" :key="item.id || item.employeeId || index">
              <td class="cell-name" data-label="ชื่อ-นามสกุล">
                <span class="name-stack">
                  <span>{{ item.name || DASH }}</span>
                  <span v-if="item.sharedDeviceCount > 0" class="device-flag">
                    เครื่องเดียวกับอีก {{ item.sharedDeviceCount }} คน
                  </span>
                </span>
              </td>
              <td class="cell-code" data-label="รหัสพนักงาน">
                {{ item.employeeCode || DASH }}
              </td>
              <td data-label="แผนก">{{ item.departmentName || DASH }}</td>
              <td data-label="สถานะ">
                <span class="status-pill" :class="`tone-${toneOfStatus(item.status)}`">
                  {{ item.status || DASH }}
                </span>
              </td>
              <td class="cell-manage" data-label="จัดการ">
                <span class="manage-actions">
                  <button
                    type="button"
                    class="form-btn row-btn"
                    :disabled="!item.employeeId"
                    :aria-label="`แก้สถานะ ${item.name || DASH}`"
                    @click="openEdit(item)"
                  >
                    แก้สถานะ
                  </button>
                  <button
                    type="button"
                    class="form-btn form-btn--danger row-btn delete-btn"
                    :disabled="!item.employeeId"
                    :aria-label="`ลบรายการ ${item.name || DASH}`"
                    @click="openDelete(item)"
                  >
                    ลบรายการ
                  </button>
                </span>
              </td>
              <td class="cell-time" data-label="เวลาลงทะเบียน">
                {{ item.time ? `${item.time} น.` : DASH }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p v-if="notice" ref="noticeText" class="notice notice-text" role="status" tabindex="-1">{{ notice }}</p>

      <p v-if="!loading && !errorMessage && total > 0" class="total-note">
        ทั้งหมด {{ total }} คน
      </p>
    </section>

    <FormDialog
      :open="closeOpen"
      title-id="close-cycle-title"
      title="ปิดรอบและตัดสถานะไม่เข้าร่วม"
      :busy="closing"
      @close="cancelClose"
    >
      <p class="dialog-text">{{ cycleLabel || cycle }}</p>
      <p class="dialog-text">
        จะตัด <strong>{{ closeCount }}</strong> คน ที่ยังไม่มีรายชื่อในรอบนี้เป็น “ไม่เข้าร่วม”
        (จาก roster ทั้งหมด {{ summary.rosterCount }} คน)
      </p>
      <p class="dialog-text">แถวที่มีสถานะอยู่แล้วจะไม่ถูกแก้ไข และกดซ้ำจะไม่เพิ่มรายชื่อใหม่</p>
      <p v-if="closeError" class="form-alert" role="alert">{{ closeError }}</p>
      <div class="dialog-actions">
        <button type="button" class="form-btn" data-autofocus :disabled="closing" @click="cancelClose">ยกเลิก</button>
        <button type="button" class="form-btn form-btn--danger" :disabled="closing" @click="confirmClose">
          {{ closing ? 'กำลังตัดสถานะ…' : 'ยืนยันปิดรอบ' }}
        </button>
      </div>
    </FormDialog>

    <FormDialog
      :open="deleteItem !== null"
      title-id="delete-row-title"
      title="ลบรายการลงทะเบียน"
      :busy="deleting"
      @close="cancelDelete"
    >
      <p class="dialog-text">{{ deleteItem.name || DASH }} · {{ cycleLabel || DASH }}</p>
      <p class="dialog-text">
        รายชื่อนี้จะหายจากรอบนี้ ถ้ายังไม่หมดเวลาลงทะเบียน เจ้าตัวสแกน QR ลงใหม่ได้
      </p>
      <p v-if="deleteItem.sharedDeviceCount > 0" class="form-alert alert-warn">
        รายการนี้ลงจากเครื่องเดียวกับอีก {{ deleteItem.sharedDeviceCount }} คน
      </p>
      <p v-if="deleteError" class="form-alert inline-error" role="alert">{{ deleteError }}</p>
      <div class="dialog-actions">
        <button type="button" class="form-btn" data-autofocus :disabled="deleting" @click="cancelDelete">ยกเลิก</button>
        <button type="button" class="form-btn form-btn--danger btn-danger" :disabled="deleting" @click="confirmDelete">
          {{ deleting ? 'กำลังลบ…' : 'ลบรายการ' }}
        </button>
      </div>
    </FormDialog>

    <FormDialog
      :open="editOpen"
      title-id="edit-status-title"
      title="แก้ไขสถานะการเข้าร่วมประชุม"
      :busy="saving"
      @close="closeEdit"
    >
      <p class="dialog-text">{{ editItem?.name || DASH }} · {{ cycleLabel || DASH }}</p>
      <label class="dialog-field">
        <span class="form-label">สถานะใหม่</span>
        <select v-model="editStatus" class="form-control" data-autofocus :disabled="saving">
          <option value="" disabled>เลือกสถานะ</option>
          <option v-for="entry in summary.statuses" :key="entry" :value="entry">{{ entry }}</option>
        </select>
      </label>
      <label v-if="editNeedsShift" class="dialog-field">
        <span class="form-label">กะ</span>
        <select v-model="editShift" class="form-control" :disabled="saving">
          <option value="" disabled>เลือกกะ</option>
          <option v-for="entry in SHIFT_VALUES" :key="entry" :value="entry">{{ entry }}</option>
        </select>
      </label>
      <label v-if="editNeedsReason" class="dialog-field">
        <span class="form-label">
          เหตุผล ({{ editNeedsReasonRequired ? 'จำเป็น' : 'ไม่บังคับ' }} · ไม่เกิน
          {{ REASON_MAX_LENGTH }} ตัวอักษร)
        </span>
        <textarea
          v-model="editReason"
          class="form-control"
          rows="3"
          :maxlength="REASON_MAX_LENGTH"
          :disabled="saving"
        ></textarea>
      </label>

      <p v-if="editError" class="form-alert" role="alert">{{ editError }}</p>
      <div class="dialog-actions">
        <button type="button" class="form-btn" :disabled="saving" @click="closeEdit">ยกเลิก</button>
        <button type="button" class="form-btn form-btn--primary" :disabled="!editCanSave" @click="saveEdit">
          {{ saving ? 'กำลังบันทึก…' : 'บันทึก' }}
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

.card {
  min-width: 0;
  padding: 20px;
  border-radius: 20px;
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

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px 16px;
  margin-top: 20px;
}

.field {
  flex: 1 1 240px;
  max-width: 420px;
  min-width: 0;
}

.count-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--scene);
  color: var(--ink);
  margin-bottom: 9px;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.close-row {
  display: flex;
  flex: 1 0 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.close-btn {
  min-height: 48px;
  padding: 10px 24px;
}

.gate-note {
  color: #8a4b06;
  font-size: 14px;
  line-height: 1.6;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 20px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: var(--paper-raised);
  color: var(--ink);
  font: 600 15px/1.3 'Prompt', sans-serif;
  cursor: pointer;
}

.chip-active {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

.chip-count {
  font-variant-numeric: tabular-nums;
}

.table-scroll {
  margin-top: 16px;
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

.cell-name {
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.cell-code,
.cell-time {
  font-variant-numeric: tabular-nums;
}

.name-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}

.status-pill,
.device-flag {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
}

/* Flags a row, not a status, so it is not a pill. */
.device-flag {
  border-radius: 6px;
}

.tone-ok { background: #e6f4ec; color: #1c6b3f; }
.tone-muted { background: #f1f1f1; color: #5f5f5f; }
.tone-warn,
.device-flag { background: #fff2df; color: #8a4b06; }
.tone-info { background: #e6eefa; color: #234a80; }

.manage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.row-btn {
  min-height: 44px;
  padding: 0 16px;
  font-size: 14px;
}

.load-error {
  margin: 16px 0 0;
}

.empty-text {
  margin: 24px 0;
  color: var(--ink-muted);
  font-size: 15px;
  text-align: center;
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

/* Stays in view while the list is: the pressed row can be far from the end. */
.notice-text {
  position: sticky;
  bottom: 16px;
  z-index: 1;
  margin-top: 16px;
}

.total-note {
  margin: 12px 0 0;
  color: var(--ink-muted);
  font-size: 14px;
}

.dialog-field {
  display: block;
  margin-bottom: 16px;
}

@media (hover: hover) and (pointer: fine) {
  .chip:not(.chip-active):hover {
    background: var(--scene);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .chip {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }
}

/* Phones: each row becomes a labelled card, and the notice clears the bottom dock. */
@media (max-width: 720px) {
  .notice-text {
    bottom: calc(100px + env(safe-area-inset-bottom));
  }

  .table thead {
    display: none;
  }

  .table,
  .table tbody {
    display: block;
  }

  .table tr {
    display: flex;
    flex-direction: column;
    margin-bottom: 12px;
    padding: 12px 14px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--paper-raised);
  }

  .table td {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    gap: 8px;
    align-items: center;
    padding: 5px 0;
    border-bottom: 0;
    font-size: 15px;
  }

  .table td::before {
    content: attr(data-label);
    color: var(--ink-muted);
    font-size: 14px;
    font-weight: 400;
  }

  .table td > .status-pill {
    justify-self: start;
  }

  /* The actions close the card. */
  .table .cell-manage {
    order: 1;
    grid-template-columns: minmax(0, 1fr);
  }

  .table .cell-manage::before {
    content: none;
  }
}
</style>
