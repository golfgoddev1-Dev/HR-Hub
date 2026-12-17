<script setup>
// Registrant list for the meeting controller. Read-only: it consumes the
// existing Worker GET endpoints (dashboard summary for the cycle picker and
// status labels, dashboard registrants for the rows) and never writes.
import { computed, nextTick, ref, watch } from 'vue'

import { postJson } from '../api.js'
import { focusPanel, restoreFocus, trapTabKey } from '../lib/dialog-focus.js'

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
const deletePanel = ref(null)
const deleteCancel = ref(null)
let deleteOpener = null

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
async function openDelete(item) {
  deleteOpener = document.activeElement
  deleteItem.value = item
  deleteError.value = ''
  notice.value = ''
  await nextTick()
  // The safe choice takes focus, so a stray Enter never deletes.
  focusPanel(deletePanel.value, deleteCancel.value)
}

function cancelDelete() {
  if (deleting.value) return
  deleteItem.value = null
  restoreFocus(deleteOpener)
}

function onDeleteKeydown(event) {
  if (event.key === 'Escape') cancelDelete()
  else trapTabKey(event, deletePanel.value)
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
      <main class="page-main">
        <RouterLink to="/meeting/controller" class="back-link">
          <span class="material-symbols-outlined back-icon">arrow_back</span>
          กลับหน้าหลัก
        </RouterLink>

        <div class="page-head">
          <h1>ผู้เข้าร่วมและรายชื่อลงทะเบียน</h1>
          <p>รายชื่อพนักงานที่ลงทะเบียนไว้ในแต่ละรอบประชุม</p>
        </div>

        <section class="card">
          <div class="tabs" role="group" aria-label="เลือกประเภทการประชุม">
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
              <span class="field-label">รอบประชุม</span>
              <select
                class="select"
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
                class="edit-btn close-btn"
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

          <div v-if="loading" class="skeleton-list">
            <p class="skeleton-status" role="status" aria-live="polite">กำลังโหลด…</p>
            <div class="skeleton-rows" aria-hidden="true">
              <div v-for="n in 5" :key="n" class="skeleton-row">
                <div class="skeleton-row-head">
                  <span class="skeleton-bar skeleton-code"></span>
                  <span class="skeleton-bar skeleton-badge"></span>
                </div>
                <span class="skeleton-bar skeleton-title"></span>
                <div class="skeleton-facts">
                  <span v-for="f in 4" :key="f" class="skeleton-fact">
                    <span class="skeleton-bar skeleton-label"></span>
                    <span class="skeleton-bar skeleton-value"></span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          <p v-else-if="errorMessage" class="inline-error" role="alert">{{ errorMessage }}</p>

          <p v-else-if="total === 0" class="empty-text">{{ EMPTY_MESSAGE }}</p>

          <p v-else-if="filteredItems.length === 0" class="empty-text">{{ EMPTY_FILTER_MESSAGE }}</p>

          <div v-else class="table-wrap">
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
                        class="edit-btn"
                        :disabled="!item.employeeId"
                        @click="openEdit(item)"
                      >
                        แก้สถานะ
                      </button>
                      <button
                        type="button"
                        class="edit-btn delete-btn"
                        :disabled="!item.employeeId"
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

          <p v-if="notice" class="notice-text" role="status">{{ notice }}</p>

          <p v-if="!loading && !errorMessage && total > 0" class="total-note">
            ทั้งหมด {{ total }} คน
          </p>
        </section>
        <!-- Teleported so the backdrop covers the phone dock too. -->
        <Teleport to="body">
        <div v-if="closeOpen" class="modal-backdrop" @click.self="cancelClose">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="close-cycle-title">
            <h2 id="close-cycle-title" class="modal-title">ปิดรอบและตัดสถานะไม่เข้าร่วม</h2>
            <p class="modal-subject">{{ cycleLabel || cycle }}</p>

            <p class="close-summary">
              จะตัด <strong>{{ closeCount }}</strong> คน ที่ยังไม่มีรายชื่อในรอบนี้เป็น “ไม่เข้าร่วม”
              (จาก roster ทั้งหมด {{ summary.rosterCount }} คน)
            </p>
            <p class="close-summary close-warn">
              แถวที่มีสถานะอยู่แล้วจะไม่ถูกแก้ไข และกดซ้ำจะไม่เพิ่มรายชื่อใหม่
            </p>

            <p v-if="closeError" class="inline-error" role="alert">{{ closeError }}</p>

            <div class="modal-actions">
              <button type="button" class="btn-secondary" :disabled="closing" @click="cancelClose">
                ยกเลิก
              </button>
              <button type="button" class="btn-primary" :disabled="closing" @click="confirmClose">
                {{ closing ? 'กำลังตัดสถานะ…' : 'ยืนยันปิดรอบ' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="deleteItem" class="modal-backdrop" @click.self="cancelDelete">
          <div
            ref="deletePanel"
            class="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-row-title"
            tabindex="-1"
            @keydown="onDeleteKeydown"
          >
            <h2 id="delete-row-title" class="modal-title">ลบรายการลงทะเบียน</h2>
            <p class="modal-subject">{{ deleteItem.name || DASH }} · {{ cycleLabel || DASH }}</p>

            <p class="close-summary">
              รายชื่อนี้จะหายจากรอบนี้ ถ้ายังไม่หมดเวลาลงทะเบียน เจ้าตัวสแกน QR ลงใหม่ได้
            </p>
            <p v-if="deleteItem.sharedDeviceCount > 0" class="close-summary close-warn">
              รายการนี้ลงจากเครื่องเดียวกับอีก {{ deleteItem.sharedDeviceCount }} คน
            </p>

            <p v-if="deleteError" class="inline-error" role="alert">{{ deleteError }}</p>

            <div class="modal-actions">
              <button ref="deleteCancel" type="button" class="btn-secondary" :disabled="deleting" @click="cancelDelete">
                ยกเลิก
              </button>
              <button type="button" class="btn-danger" :disabled="deleting" @click="confirmDelete">
                {{ deleting ? 'กำลังลบ…' : 'ลบรายการ' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="editOpen" class="modal-backdrop" @click.self="closeEdit">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="edit-status-title">
            <h2 id="edit-status-title" class="modal-title">แก้ไขสถานะการเข้าร่วมประชุม</h2>
            <p class="modal-subject">{{ editItem?.name || DASH }} · {{ cycleLabel || DASH }}</p>

            <label class="field">
              <span class="field-label">สถานะใหม่</span>
              <select v-model="editStatus" class="select">
                <option value="" disabled>เลือกสถานะ</option>
                <option v-for="status in summary.statuses" :key="status" :value="status">
                  {{ status }}
                </option>
              </select>
            </label>

            <label v-if="editNeedsShift" class="field">
              <span class="field-label">กะ</span>
              <select v-model="editShift" class="select">
                <option value="" disabled>เลือกกะ</option>
                <option v-for="shift in SHIFT_VALUES" :key="shift" :value="shift">
                  {{ shift }}
                </option>
              </select>
            </label>

            <label v-if="editNeedsReason" class="field">
              <span class="field-label">
                เหตุผล ({{ editNeedsReasonRequired ? 'จำเป็น' : 'ไม่บังคับ' }} · ไม่เกิน
                {{ REASON_MAX_LENGTH }} ตัวอักษร)
              </span>
              <textarea
                v-model="editReason"
                class="textarea"
                rows="3"
                :maxlength="REASON_MAX_LENGTH"
              ></textarea>
            </label>

            <p v-if="editError" class="inline-error" role="alert">{{ editError }}</p>

            <div class="modal-actions">
              <button type="button" class="btn-secondary" :disabled="saving" @click="closeEdit">
                ยกเลิก
              </button>
              <button type="button" class="btn-primary" :disabled="!editCanSave" @click="saveEdit">
                {{ saving ? 'กำลังบันทึก…' : 'บันทึก' }}
              </button>
            </div>
          </div>
        </div>
        </Teleport>
      </main>
</template>

<style scoped>

.material-symbols-outlined {
  font-family: 'Material Symbols Outlined', sans-serif;
  font-weight: normal;
  font-style: normal;
  font-size: 20px;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  white-space: nowrap;
  font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24;
}

.page-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: #1b2a24;
  font-family: 'Sarabun', sans-serif;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  max-width: 100%;
  min-height: 44px;
  padding: 7px 14px;
  /* 3.5:1 on white; the old #d8e4de edge was 1.31:1. */
  border: 1px solid #6f9085;
  border-radius: 999px;
  background: #ffffff;
  color: #115447;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
}

.back-icon {
  font-size: 18px;
}

.page-head h1 {
  margin: 0;
  font-size: var(--controller-h1-size, 22px);
  line-height: 1.35;
  color: #115447;
  overflow-wrap: anywhere;
}

.page-head p {
  margin: 6px 0 0;
  color: #5a6b64;
  font-size: 14px;
  line-height: 1.6;
}

.card {
  padding: 16px;
  border: 1px solid #e3e8e6;
  border-radius: 16px;
  background: #ffffff;
  min-width: 0;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tab {
  min-height: 44px;
  padding: 8px 14px;
  border: 1px solid #d8e4de;
  border-radius: 999px;
  background: #ffffff;
  color: #3d4f49;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.tab-active {
  border-color: #176c5b;
  background: #176c5b;
  color: #ffffff;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-top: 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 220px;
}

.field-label {
  font-size: 12px;
  font-weight: 600;
  color: #5a6b64;
}

.select {
  width: 100%;
  max-width: 100%;
  padding: 9px 12px;
  border: 1px solid #d8e4de;
  border-radius: 10px;
  background: #ffffff;
  color: #1b2a24;
  font-family: inherit;
  font-size: 14px;
}

.select:disabled {
  background: #f2f5f3;
  color: #8a9992;
}

.count-tag {
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  border-radius: 999px;
  background: #eaf3ef;
  color: #115447;
  font-size: 13px;
  font-weight: 600;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 5px 12px;
  border: 1px solid #dbe6e0;
  border-radius: 999px;
  background: #ffffff;
  color: #3d4f49;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.chip-active {
  border-color: #176c5b;
  background: #eaf3ef;
  color: #115447;
}

.chip-count {
  font-variant-numeric: tabular-nums;
  color: #6b7a75;
}

.table-wrap {
  margin-top: 14px;
  width: 100%;
  min-width: 0;
  overflow-x: auto;
}

.table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 14px;
}

.table th,
.table td {
  padding: 10px 8px;
  text-align: left;
  vertical-align: top;
  border-bottom: 1px solid #eef1ef;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.table th {
  color: #5a6b64;
  font-size: 12px;
  font-weight: 600;
  white-space: normal;
}

.cell-name {
  font-weight: 600;
}

.cell-code,
.cell-time {
  font-variant-numeric: tabular-nums;
  color: #3d4f49;
}

.status-pill {
  display: inline-flex;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.tone-ok {
  background: #e4f5ec;
  color: #14624a;
}

.tone-muted {
  background: #eef1ef;
  color: #55645e;
}

.tone-warn {
  background: #fdf0e3;
  color: #8a4b12;
}

.tone-info {
  background: #e8f1fb;
  color: #1e4f86;
}

.total-note {
  margin: 12px 0 0;
  color: #5a6b64;
  font-size: 13px;
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 140px;
  margin-top: 14px;
  color: #4b5b55;
  font-size: 14px;
  text-align: center;
}

.inline-error {
  margin: 14px 0 0;
  color: #b3261e;
  font-size: 13px;
  line-height: 1.6;
}

.empty-text {
  margin: 20px 0;
  color: #6b7a75;
  font-size: 14px;
  text-align: center;
}

.manage-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.name-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}

/* Same amber pair as .tone-warn (#8a4b12 on #fdf0e3); flags a row, not a status. */
.device-flag {
  padding: 2px 8px;
  border-radius: 6px;
  background: #fdf0e3;
  color: #8a4b12;
  font-size: 12px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.edit-btn {
  min-height: 44px;
  padding: 5px 12px;
  border: 1px solid #d8e4de;
  border-radius: 999px;
  background: #ffffff;
  color: #115447;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.edit-btn:disabled {
  color: #9aa8a3;
  cursor: default;
}

.notice-text {
  margin: 12px 0 0;
  color: #14624a;
  font-size: 13px;
  font-weight: 600;
}

.modal-backdrop {
  position: fixed;
  /* Teleported out of .page-main, so the page type is restated here. */
  font-family: 'Sarabun', sans-serif;
  color: #1b2a24;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(17, 84, 71, 0.45);
}

.modal {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 420px;
  max-height: calc(100vh - 32px);
  margin: auto;
  overflow-y: auto;
  padding: 20px;
  border-radius: 16px;
  background: #ffffff;
}

/* The .field row layout uses a 220px flex basis for the page controls; inside
   the column modal that basis would become a 220px tall gap per field. */
.modal .field {
  flex: 0 0 auto;
}

.modal .inline-error {
  margin: 0;
}

.modal-title {
  margin: 0;
  font-size: 18px;
  line-height: 1.4;
  color: #115447;
}

.modal-subject {
  margin: 0;
  color: #5a6b64;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.textarea {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid #d8e4de;
  border-radius: 10px;
  color: #1b2a24;
  font-family: inherit;
  font-size: 14px;
  resize: vertical;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.modal-actions button {
  min-height: 44px;
}

.btn-primary {
  padding: 9px 16px;
  border: 1px solid #176c5b;
  border-radius: 10px;
  background: #176c5b;
  color: #ffffff;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.btn-primary:disabled {
  border-color: #c8d6d0;
  background: #c8d6d0;
  cursor: default;
}

.btn-secondary {
  padding: 9px 16px;
  border: 1px solid #d8e4de;
  border-radius: 10px;
  background: #ffffff;
  color: #115447;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

@media (min-width: 640px) {
  .card {
    padding: 22px;
  }
}

@media (max-width: 600px) {
  .table {
    display: block;
    width: 100%;
    min-width: 0;
    font-size: 13px;
  }

  .table thead {
    display: none;
  }

  .table tbody,
  .table tr,
  .table td {
    display: block;
    width: 100%;
    min-width: 0;
  }

  .table tr {
    margin-bottom: 10px;
    padding: 10px 12px;
    border: 1px solid #eef1ef;
    border-radius: 12px;
    background: #f7faf8;
  }

  .table td {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 0;
    border-bottom: 0;
  }

  .table td::before {
    content: attr(data-label);
    flex: 0 0 auto;
    min-width: 0;
    color: #6b7a75;
    font-size: 12px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .select {
    font-size: 16px;
  }
}
.close-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  flex-basis: 100%;
}

.close-btn {
  border-color: #e0b4b0;
  color: #8f1d17;
  font-size: 13px;
}

.close-btn:disabled {
  border-color: #d8e4de;
  color: #9aa8a3;
}

.delete-btn {
  border-color: #b3261e;
  color: #8f1d17;
}

.delete-btn:disabled {
  border-color: #d8e4de;
  color: #9aa8a3;
}

.btn-danger {
  padding: 9px 16px;
  border: 1px solid #8f1d17;
  border-radius: 10px;
  background: #8f1d17;
  color: #ffffff;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.btn-danger:disabled {
  border-color: #c8d6d0;
  background: #c8d6d0;
  cursor: default;
}

.gate-note {
  color: #8a4b12;
  font-size: 12px;
}

.close-summary {
  margin: 0;
  color: #3d4f49;
  font-size: 14px;
  line-height: 1.6;
}

.close-warn {
  color: #6b7a75;
  font-size: 13px;
}

@media (hover: hover) and (pointer: fine) {
  .back-link:hover {
    background: #eaf3ef;
  }

  .edit-btn:hover:enabled {
    background: #eaf3ef;
  }

  .close-btn:hover:enabled,
  .delete-btn:hover:enabled {
    background: #fdecea;
  }
}

.skeleton-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.skeleton-list {
  display: grid;
  gap: 0;
  width: 100%;
}

.skeleton-row {
  display: grid;
  gap: 10px;
  padding: 16px 14px;
  border-radius: 14px;
}

.skeleton-row + .skeleton-row {
  border-top: 1px solid var(--line, rgba(30, 27, 75, 0.12));
}

.skeleton-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.skeleton-bar {
  display: block;
  height: 12px;
  border-radius: 999px;
  background: rgba(30, 27, 75, 0.12);
}

.skeleton-code {
  width: 108px;
  height: 14px;
}

.skeleton-badge {
  width: 64px;
  height: 24px;
}

.skeleton-title {
  width: min(56%, 260px);
  height: 20px;
}

.skeleton-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line, rgba(30, 27, 75, 0.12));
}

.skeleton-fact {
  display: grid;
  gap: 6px;
}

.skeleton-label {
  width: 46%;
  height: 10px;
}

.skeleton-value {
  width: 72%;
  height: 15px;
}

@media (min-width: 720px) {
  .skeleton-facts {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
