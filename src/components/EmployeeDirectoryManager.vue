<script setup>
import AppLoader from './AppLoader.vue'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { showNow } from '../lib/scroll-into-view.js'
import { getCached } from '../lib/data-cache.js'
import {
  SHARED_TTL_MS,
  dataKey,
  invalidateAdminOverview,
  invalidateDirectoryCatalog,
  invalidateProfile,
  loaders,
} from '../lib/shared-data.js'

const props = defineProps({
  // API base for this role, e.g. /api/hr/directory or /api/meeting/directory.
  base: { type: String, required: true },
  // HR uses the full employee editor; the meeting controller keeps the narrow
  // department/position editor.
  full: { type: Boolean, default: false },
})

// HR only: the meeting controller shares this component and never downloads it.
const HrEmployeeExportDialog = defineAsyncComponent(() => import('./HrEmployeeExportDialog.vue'))
const HrEmployeeAddDialog = defineAsyncComponent(() => import('./HrEmployeeAddDialog.vue'))

const MIN_SEARCH_LENGTH = 2
const SEARCH_DEBOUNCE_MS = 300
const NAME_MAX_LENGTH = 100

const HINT_TOO_SHORT = 'พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา'
const EMPTY_TEXT = 'ไม่พบพนักงานที่ตรงกับคำค้น'
const SEARCH_ERROR = 'ไม่สามารถค้นหาได้ กรุณาลองใหม่'
const CATALOG_ERROR = 'โหลดรายการแผนกและตำแหน่งไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'
const DETAIL_ERROR = 'โหลดข้อมูลพนักงานไม่สำเร็จ กรุณาลองใหม่'
const SAVED_TEXT = 'บันทึกข้อมูลพนักงานแล้ว'
const NATIONAL_ID_HINT = 'เว้นว่างไว้หากไม่ต้องการเปลี่ยนเลขบัตรประชาชน'
const FULL_SAVE_NOTE =
  'ระบบจะบันทึกเฉพาะช่องที่มีการเปลี่ยนแปลง และเก็บประวัติเป็นชื่อฟิลด์เท่านั้น ไม่เก็บค่าข้อมูลส่วนตัว'
const LIMITED_SAVE_NOTE = 'ระบบบันทึกเฉพาะแผนกและตำแหน่งของพนักงานคนนี้ ไม่แตะข้อมูลอื่น'
const RENAMED_TEXT = 'บันทึกชื่อใหม่แล้ว'
const RENAME_NOTE = 'การนำเข้าไฟล์ต้องใช้ชื่อใหม่ตามที่เปลี่ยนแล้ว'
const RENAME_HINT = 'ชื่อต้องไม่ว่าง ยาวไม่เกิน 100 ตัวอักษร และห้ามซ้ำกับรายการอื่น'

const query = ref('')
const results = ref([])
const searching = ref(false)
const searchError = ref('')
const searched = ref(false)

const catalog = ref({ departments: [], positions: [] })
const catalogLoading = ref(true)
const catalogError = ref('')

const editorOpen = ref(false)
const selected = ref(null)
const form = ref(emptyForm())
const saving = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const saveError = ref('')
const saveErrors = ref({})
const saveMessage = ref('')
const saveMessageEl = ref(null)
watch(saveMessage, (text) => text && showNow(saveMessageEl))

let detailSeq = 0

// ---- Export (HR only): the picker owns its own request and errors -----------
const exportOpen = ref(false)
const exportNote = ref('')

function openExport() {
  exportNote.value = ''
  exportOpen.value = true
}

/** What the dialog reports after a file is saved; the dialog owns its errors. */
function onExported({ count, truncated }) {
  if (count === null) {
    exportNote.value = 'ส่งออกไฟล์แล้ว'
    return
  }
  exportNote.value = truncated
    ? `ส่งออก ${count} รายการแรกแล้ว แต่ยังไม่ครบ กรุณาใช้คำค้นให้แคบลงแล้วส่งออกอีกครั้ง`
    : `ส่งออก ${count} รายการแล้ว`
}

// ---- Add one new hire (HR only): the dialog owns its form and errors -------
const addOpen = ref(false)
// The dialog chunk is fetched on first use, then kept so focus returns cleanly.
const addMounted = ref(false)

function openAdd() {
  saveMessage.value = ''
  addMounted.value = true
  addOpen.value = true
}

function onCreated(employee) {
  saveMessage.value = `เพิ่มพนักงาน ${employee?.employeeCode ?? ''} แล้ว · ออก PIN ชั่วคราวได้ที่หน้าจัดการรหัสผ่านพนักงาน`
  invalidateAdminOverview()
}

// ---- Resignation (HR only): deactivate, then erased after the HR window -----
// The same PATCH as the editor's save, with isActive false. Choosing "ไม่ใช้งาน"
// in the status select or the resign button both open the confirm panel
// first; nothing is sent until HR confirms.
const DEACTIVATE_POINTS = [
  'เข้าสู่ระบบไม่ได้ทันที และทุกอุปกรณ์ที่เข้าสู่ระบบอยู่จะถูกออกจากระบบ',
  'ไม่แสดงในรายชื่อสำหรับเลือกผู้อนุมัติและหัวหน้ากะ และสิทธิ์ผู้อนุมัติการลาของคนนี้จะถูกปิด',
  'ประวัติการลาและการประชุมยังเก็บไว้จนครบระยะเวลาที่ตั้งไว้ แล้วระบบจะลบข้อมูลทั้งหมดของคนนี้ถาวร กู้คืนไม่ได้',
  'ถ้าเปิดใช้งานอีกครั้งก่อนครบกำหนด การลบถาวรจะถูกยกเลิก',
]
const confirmDeactivate = ref(false)
const purgeDays = ref(null)
let purgeDaysRequested = false

// A button that swaps itself out leaves focus on <body>: hand it to what took its place.
async function focusNext(selector) {
  await nextTick()
  document.querySelector(selector)?.focus()
}

function askDeactivate() {
  if (busy.value) return
  saveError.value = ''
  saveErrors.value = {}
  confirmDeactivate.value = true
  // The safe choice takes focus, so a stray Enter never deactivates.
  focusNext('.deactivate-cancel')
}

function cancelDeactivate() {
  if (saving.value) return
  confirmDeactivate.value = false
  form.value.isActive = selected.value ? selected.value.isActive !== false : true
  focusNext('.deactivate-open')
}

function confirmDeactivation() {
  form.value.isActive = false
  saveEmployee()
}

function reactivate() {
  if (busy.value) return
  form.value.isActive = true
  saveEmployee()
}

// The status select is a second way to resign someone; it goes through the
// same confirm instead of saving quietly.
function onStatusChange(event) {
  const wantsActive = event?.target?.value === 'true'
  if (!wantsActive && selected.value && selected.value.isActive !== false) {
    form.value.isActive = true
    if (event?.target) event.target.value = 'true'
    askDeactivate()
    return
  }
  form.value.isActive = wantsActive
}

const thaiDate = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

function formatDate(value) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? thaiDate.format(date) : ''
}

const deactivatedText = computed(() => {
  const at = selected.value?.deactivatedAt
  return at ? formatDate(at) : ''
})

const purgeText = computed(() => {
  const at = selected.value?.deactivatedAt
  if (!at || !Number.isInteger(purgeDays.value)) return ''
  const due = new Date(new Date(at).getTime() + purgeDays.value * 86400000)
  return formatDate(due)
})

// Read once, only when an inactive person is opened, for the erase date.
async function loadPurgeDays() {
  if (purgeDaysRequested) return
  purgeDaysRequested = true
  try {
    const { ok, data } = await requestJson('GET', '/api/leave/hr/settings/employee-purge')
    // The real wait is the longer of the HR window and leave retention.
    const wait = Number.isInteger(data.effectiveDays) ? data.effectiveDays : data.days
    if (ok && data.ok === true && data.installed === true && Number.isInteger(wait)) {
      purgeDays.value = wait
    } else {
      purgeDaysRequested = false
    }
  } catch {
    purgeDaysRequested = false
  }
}

// ---- Full national ID (HR only), for the employee whose editor is open -----
const REVEAL_ERROR = 'ไม่สามารถแสดงเลขบัตรประชาชนได้'
const revealedId = ref('')
const revealing = ref(false)
const revealError = ref('')

// Audit-only action: one POST that the API counts as one access for the day.
// detailSeq changes whenever the editor opens or closes, so a late answer can
// never paint one person's number on another person's editor.
async function revealNationalId() {
  if (!selected.value || revealing.value || revealedId.value) return
  const seq = detailSeq
  const employeeId = selected.value.id
  revealing.value = true
  revealError.value = ''
  try {
    const response = await fetch(
      `/api/hr/employees/${encodeURIComponent(employeeId)}/reveal-national-id`,
      { method: 'POST', credentials: 'same-origin' }
    )
    const data = await response.json().catch(() => ({}))
    if (seq !== detailSeq) return
    if (!response.ok || data.ok !== true) {
      revealError.value = typeof data.message === 'string' ? data.message : REVEAL_ERROR
      return
    }
    revealedId.value = String(data.nationalId ?? '')
  } catch {
    if (seq === detailSeq) revealError.value = REVEAL_ERROR
  } finally {
    if (seq === detailSeq) revealing.value = false
  }
}

// ---- Leave quota (HR only): one value per leave type, for one year ---------
const QUOTA_LOAD_ERROR = 'โหลดโควตาวันลาไม่สำเร็จ กรุณาลองใหม่'
const QUOTA_SAVE_ERROR = 'บันทึกโควตาวันลาไม่สำเร็จ กรุณาลองใหม่'
const QUOTA_DAYS_ERROR = 'จำนวนวันต้องอยู่ระหว่าง 0 ถึง 366 วัน และเพิ่มทีละครึ่งวัน'
const QUOTA_READ_FIX = 'ตรวจสอบการเชื่อมต่อแล้วลองโหลดอีกครั้ง'
const QUOTA_SAVE_FIX = 'ตรวจสอบค่าที่กรอกแล้วลองบันทึกอีกครั้ง'

const currentYear = new Date().getFullYear()
const quotaYears = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1, currentYear + 2]
const quotaOpen = ref(false)
const quotaYear = ref(currentYear)
const quotaRows = ref([])
const quotaLoaded = ref(false)
const quotaLoading = ref(false)
const quotaSaving = ref(false)
const quotaError = ref('')
const quotaFix = ref('')
const quotaNotice = ref('')

// An empty value is allowed: it means "no quota" and clears the row. A value
// must be a whole or half day inside the same range the Worker accepts.
const quotaValid = computed(() =>
  quotaRows.value.every((row) => {
    if (row.days === '' || row.days === null || row.days === undefined) return true
    const days = Number(row.days)
    if (Number.isFinite(days) === false) return false
    if (days < 0 || days > 366) return false
    return Number.isInteger(days * 2)
  })
)

function quotaFormRows(results) {
  return (Array.isArray(results) ? results : []).map((row) => ({
    leaveTypeId: row.leaveTypeId,
    name: row.name,
    days: row.quota === null || row.quota === undefined ? '' : Number(row.quota),
  }))
}

async function readQuotas() {
  if (!selected.value) return
  const seq = detailSeq
  const employeeId = selected.value.id
  quotaLoading.value = true
  quotaError.value = ''
  quotaFix.value = ''
  quotaNotice.value = ''
  try {
    const response = await fetch(
      `/api/hr/employees/${encodeURIComponent(employeeId)}/leave-quotas?year=${quotaYear.value}`,
      { credentials: 'same-origin' }
    )
    const data = await response.json().catch(() => ({}))
    if (seq !== detailSeq) return
    if (!response.ok || data.ok !== true) {
      quotaError.value = typeof data.message === 'string' ? data.message : QUOTA_LOAD_ERROR
      quotaFix.value = QUOTA_READ_FIX
      quotaRows.value = []
      return
    }
    quotaRows.value = quotaFormRows(data.results)
    quotaLoaded.value = true
  } catch {
    if (seq !== detailSeq) return
    quotaError.value = QUOTA_LOAD_ERROR
    quotaFix.value = QUOTA_READ_FIX
    quotaRows.value = []
  } finally {
    if (seq === detailSeq) quotaLoading.value = false
  }
}

async function saveQuotas() {
  if (!selected.value || quotaSaving.value || !quotaValid.value) return
  const seq = detailSeq
  const employeeId = selected.value.id
  quotaSaving.value = true
  quotaError.value = ''
  quotaFix.value = ''
  quotaNotice.value = ''
  try {
    const quotas = quotaRows.value.map((row) => ({
      leaveTypeId: row.leaveTypeId,
      days: row.days === '' || row.days === null || row.days === undefined ? null : Number(row.days),
    }))
    const response = await fetch(
      `/api/hr/employees/${encodeURIComponent(employeeId)}/leave-quotas`,
      {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: quotaYear.value, quotas }),
      }
    )
    const data = await response.json().catch(() => ({}))
    if (seq !== detailSeq) return
    if (!response.ok || data.ok !== true) {
      quotaError.value = typeof data.message === 'string' ? data.message : QUOTA_SAVE_ERROR
      quotaFix.value = QUOTA_SAVE_FIX
      return
    }
    quotaRows.value = quotaFormRows(data.results)
    quotaNotice.value = 'บันทึกโควตาวันลาแล้ว'
  } catch {
    if (seq !== detailSeq) return
    quotaError.value = QUOTA_SAVE_ERROR
    quotaFix.value = QUOTA_SAVE_FIX
  } finally {
    if (seq === detailSeq) {
      quotaSaving.value = false
      // The button was disabled while saving, which drops its focus.
      if (document.activeElement === document.body) focusNext('.quota-save')
    }
  }
}

// The section is closed until asked for, so opening an editor costs no quota
// request; the first expand for this person reads the current year.
function toggleQuota() {
  quotaOpen.value = !quotaOpen.value
  if (quotaOpen.value && !quotaLoaded.value && !quotaLoading.value) readQuotas()
}

/** Everything that belongs to one opened employee, back to its empty state. */
function resetEmployeeExtras() {
  revealedId.value = ''
  revealing.value = false
  revealError.value = ''
  quotaOpen.value = false
  quotaYear.value = currentYear
  quotaRows.value = []
  quotaLoaded.value = false
  quotaLoading.value = false
  quotaSaving.value = false
  quotaError.value = ''
  quotaFix.value = ''
  quotaNotice.value = ''
}

function emptyForm() {
  return {
    employeeCode: '',
    firstName: '',
    lastName: '',
    nationalId: '',
    email: '',
    phone: '',
    departmentId: '',
    positionId: '',
    isActive: true,
  }
}

function formFromEmployee(employee) {
  return {
    employeeCode: employee.employeeCode ?? '',
    firstName: employee.firstName ?? '',
    lastName: employee.lastName ?? '',
    nationalId: '',
    email: employee.email ?? '',
    phone: employee.phone ?? '',
    departmentId: employee.departmentId ?? '',
    positionId: employee.positionId ?? '',
    isActive: employee.isActive !== false,
  }
}

function onNationalIdInput(event) {
  const digits = String(event?.target?.value ?? '').replace(/\D/g, '').slice(0, 13)
  form.value.nationalId = digits
  if (event?.target) event.target.value = digits
}

const renaming = ref({ kind: '', id: '' })
const renameValue = ref('')
const renameBusy = ref(false)
const renameError = ref('')
const renameMessage = ref('')

let debounceId = null
let searchSeq = 0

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

async function loadCatalog() {
  catalogLoading.value = true
  catalogError.value = ''
  try {
    // Departments and positions change only when HR renames one.
    const data = await getCached(dataKey.directoryCatalog(props.base), loaders.directoryCatalog(props.base), { ttlMs: SHARED_TTL_MS })
    const ok = data.ok === true
    if (!ok || data.ok !== true) {
      catalogError.value = typeof data.message === 'string' ? data.message : CATALOG_ERROR
      return
    }
    catalog.value = {
      departments: Array.isArray(data.departments) ? data.departments : [],
      positions: Array.isArray(data.positions) ? data.positions : [],
    }
  } catch {
    catalogError.value = CATALOG_ERROR
  } finally {
    catalogLoading.value = false
  }
}

async function runSearch(term) {
  const seq = ++searchSeq
  searching.value = true
  searchError.value = ''
  try {
    const params = new URLSearchParams({ q: term })
    const { ok, data } = await requestJson('GET', `${props.base}/employees?${params.toString()}`)
    if (seq !== searchSeq) return
    if (!ok || data.ok !== true) {
      results.value = []
      searched.value = false
      searchError.value = typeof data.message === 'string' ? data.message : SEARCH_ERROR
      return
    }
    results.value = Array.isArray(data.results) ? data.results : []
    searched.value = true
  } catch {
    if (seq !== searchSeq) return
    results.value = []
    searched.value = false
    searchError.value = SEARCH_ERROR
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

watch(query, (value) => {
  if (debounceId) clearTimeout(debounceId)
  searchSeq += 1
  searchError.value = ''
  searched.value = false

  const term = value.trim()
  if (term.length < MIN_SEARCH_LENGTH) {
    results.value = []
    searching.value = false
    return
  }

  debounceId = setTimeout(() => {
    debounceId = null
    runSearch(term)
  }, SEARCH_DEBOUNCE_MS)
})

const hint = computed(() => {
  const term = query.value.trim()
  if (term.length === 0) return ''
  if (term.length < MIN_SEARCH_LENGTH) return HINT_TOO_SHORT
  return ''
})

const hasCatalog = computed(
  () => catalog.value.departments.length > 0 && !catalogLoading.value
)

function departmentName(id) {
  if (!id) return '—'
  const found = catalog.value.departments.find((item) => item.id === id)
  return found ? found.name : '—'
}

function positionName(id) {
  if (!id) return 'ไม่ระบุ'
  const found = catalog.value.positions.find((item) => item.id === id)
  return found ? found.name : '—'
}

// Older rows already carry the prefix inside full_name; do not repeat it.
function displayName(item) {
  const name = item.fullName || '—'
  const prefix = item.namePrefix
  if (!prefix || name.startsWith(prefix)) return name
  return `${prefix} ${name}`
}

let editorOpener = null

async function openEmployee(item) {
  if (!item) return
  editorOpener = document.activeElement
  const seq = ++detailSeq
  selected.value = { ...item }
  form.value = formFromEmployee(item)
  confirmDeactivate.value = false
  resetEmployeeExtras()
  saveError.value = ''
  saveErrors.value = {}
  saveMessage.value = ''
  detailError.value = ''
  detailLoading.value = false
  editorOpen.value = true

  if (!props.full) return

  detailLoading.value = true
  try {
    const { ok, data } = await requestJson(
      'GET',
      `${props.base}/employees/${encodeURIComponent(item.id)}`
    )
    if (seq !== detailSeq) return
    if (!ok || data.ok !== true || !data.employee) {
      detailError.value = typeof data.message === 'string' ? data.message : DETAIL_ERROR
      return
    }
    selected.value = { ...item, ...data.employee }
    form.value = formFromEmployee(data.employee)
    if (data.employee.isActive === false) loadPurgeDays()
  } catch {
    if (seq === detailSeq) detailError.value = DETAIL_ERROR
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

// Either save in flight (the employee or the leave quota) keeps the editor open.
const busy = computed(() => saving.value || quotaSaving.value)

function closeEditor() {
  if (busy.value) return
  editorOpen.value = false
}

// The row is cleared only after the dialog has finished closing, so the card
// does not vanish before the closing animation ends.
function onDialogClosed() {
  if (busy.value || editorOpen.value) return
  detailSeq += 1
  selected.value = null
  form.value = emptyForm()
  confirmDeactivate.value = false
  resetEmployeeExtras()
  saveError.value = ''
  saveErrors.value = {}
  detailError.value = ''
  detailLoading.value = false
  if (editorOpener?.isConnected) editorOpener.focus()
  editorOpener = null
}

// The dialog asks to close on the ×, Cancel, Esc and a scrim click. A save in
// flight must never be abandoned half way, so those requests are ignored.
function onDialogModel(value) {
  if (!value) {
    if (busy.value) return
    closeEditor()
    return
  }
  editorOpen.value = true
}

const canSave = computed(() => {
  if (
    !selected.value ||
    busy.value ||
    detailLoading.value ||
    detailError.value ||
    !hasCatalog.value
  ) {
    return false
  }
  if (!form.value.departmentId) return false

  if (!props.full) {
    const departmentChanged = form.value.departmentId !== (selected.value.departmentId ?? '')
    const positionChanged = (form.value.positionId || '') !== (selected.value.positionId ?? '')
    return departmentChanged || positionChanged
  }

  if (!form.value.employeeCode.trim() || !form.value.firstName.trim()) return false

  const employeeCode = form.value.employeeCode.trim()
  const firstName = form.value.firstName.trim()
  const lastName = form.value.lastName.trim()
  const email = form.value.email.trim()
  const phone = form.value.phone.trim()
  const nationalId = form.value.nationalId.replace(/\D/g, '')

  return (
    employeeCode !== (selected.value.employeeCode ?? '') ||
    firstName !== (selected.value.firstName ?? '') ||
    lastName !== (selected.value.lastName ?? '') ||
    nationalId.length > 0 ||
    email !== (selected.value.email ?? '') ||
    phone !== (selected.value.phone ?? '') ||
    form.value.departmentId !== (selected.value.departmentId ?? '') ||
    (form.value.positionId || '') !== (selected.value.positionId ?? '') ||
    form.value.isActive !== (selected.value.isActive !== false)
  )
})

async function saveEmployee() {
  if (!canSave.value) return
  saving.value = true
  saveError.value = ''
  saveErrors.value = {}
  saveMessage.value = ''
  try {
    const payload = props.full
      ? {
          employeeCode: form.value.employeeCode.trim(),
          firstName: form.value.firstName.trim(),
          lastName: form.value.lastName.trim(),
          nationalId: form.value.nationalId.replace(/\D/g, ''),
          email: form.value.email.trim(),
          phone: form.value.phone.trim(),
          departmentId: form.value.departmentId,
          positionId: form.value.positionId ? form.value.positionId : null,
          isActive: form.value.isActive,
        }
      : {
          departmentId: form.value.departmentId,
          positionId: form.value.positionId ? form.value.positionId : null,
        }

    const { ok, data } = await requestJson(
      'PATCH',
      `${props.base}/employees/${encodeURIComponent(selected.value.id)}`,
      payload
    )
    if (!ok || data.ok !== true) {
      saveErrors.value = data.errors && typeof data.errors === 'object' ? data.errors : {}
      saveError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      if (props.full && selected.value) form.value.isActive = selected.value.isActive !== false
      return
    }
    const wasActive = selected.value.isActive !== false
    const employee = data.employee
    if (employee) {
      selected.value = { ...selected.value, ...employee }
      results.value = results.value.map((row) => (row.id === employee.id ? { ...row, ...employee } : row))
    }
    editorOpen.value = false
    confirmDeactivate.value = false
    if (props.full && wasActive && form.value.isActive === false) {
      saveMessage.value = `ปิดการใช้งาน ${selected.value.employeeCode ?? ''} แล้ว · ออกจากระบบทุกอุปกรณ์แล้ว`
    } else if (props.full && !wasActive && form.value.isActive === true) {
      saveMessage.value = `เปิดใช้งาน ${selected.value.employeeCode ?? ''} อีกครั้งแล้ว · ยกเลิกการลบถาวรแล้ว`
    } else {
      saveMessage.value = SAVED_TEXT
    }
    invalidateAdminOverview()
    if (props.full) invalidateProfile()
  } catch {
    saveError.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

function listOf(kind) {
  return kind === 'departments' ? catalog.value.departments : catalog.value.positions
}

function startRename(kind, item) {
  renaming.value = { kind, id: item.id }
  renameValue.value = item.name
  renameError.value = ''
  renameMessage.value = ''
  focusNext('.rename-input')
}

function cancelRename() {
  if (renameBusy.value) return
  const { id } = renaming.value
  renaming.value = { kind: '', id: '' }
  focusNext(`[data-rename="${id}"]`)
  renameValue.value = ''
  renameError.value = ''
}

const renamingCurrentName = computed(() => {
  if (!renaming.value.id) return ''
  const found = listOf(renaming.value.kind).find((item) => item.id === renaming.value.id)
  return found ? found.name : ''
})

const trimmedRename = computed(() => renameValue.value.trim())

const canRename = computed(() => {
  if (!renaming.value.id || renameBusy.value) return false
  if (trimmedRename.value.length === 0) return false
  if (Array.from(trimmedRename.value).length > NAME_MAX_LENGTH) return false
  return trimmedRename.value !== renamingCurrentName.value
})

async function submitRename() {
  if (!canRename.value) return
  const { kind, id } = renaming.value
  renameBusy.value = true
  renameError.value = ''
  renameMessage.value = ''
  try {
    const { ok, data } = await requestJson(
      'PATCH',
      `${props.base}/${kind}/${encodeURIComponent(id)}`,
      { name: trimmedRename.value }
    )
    if (!ok || data.ok !== true) {
      renameError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    const saved = data.item
    if (saved) {
      const key = kind === 'departments' ? 'departments' : 'positions'
      catalog.value = {
        ...catalog.value,
        [key]: catalog.value[key]
          .map((item) => (item.id === saved.id ? { ...item, name: saved.name } : item))
          .sort((a, b) => a.name.localeCompare(b.name, 'th')),
      }
    }
    renaming.value = { kind: '', id: '' }
    focusNext(`[data-rename="${id}"]`)
    renameValue.value = ''
    renameMessage.value = RENAMED_TEXT
    // The department name is cached by the catalog and the profile form.
    invalidateDirectoryCatalog()
  } catch {
    renameError.value = SAVE_ERROR
  } finally {
    renameBusy.value = false
  }
}

onMounted(loadCatalog)

onBeforeUnmount(() => {
  if (debounceId) clearTimeout(debounceId)
})
</script>

<template>
  <div class="manager" :class="{ 'is-full': props.full }">
    <section class="card">
      <h2 class="card-title">ค้นหาพนักงาน</h2>
      <p class="card-sub">
        ค้นด้วยชื่อหรือรหัสพนักงาน อย่างน้อย 2 ตัวอักษร · แสดงสูงสุด 50 รายการ ·
        แสดงเฉพาะข้อมูลที่จำเป็นต่อการแก้ไข
      </p>

      <label class="search">
        <span class="search-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <circle cx="11" cy="11" r="7" />
            <line x1="16.5" y1="16.5" x2="21" y2="21" />
          </svg>
        </span>
        <input
          v-model="query"
          type="search"
          placeholder="พิมพ์ชื่อ หรือรหัสพนักงาน"
          autocomplete="off"
          aria-label="ค้นหาพนักงาน"
        />
      </label>

      <p v-if="hint" class="tip">{{ hint }}</p>
      <p v-if="searching" class="tip">กำลังค้นหา…</p>
      <p v-if="searchError" class="inline-error" role="alert">{{ searchError }}</p>
      <p v-if="saveMessage" ref="saveMessageEl" class="inline-ok" role="status">{{ saveMessage }}</p>

      <!-- The export follows the search above: 2 letters or more narrows the file. -->
      <div v-if="props.full" class="toolbar">
        <button type="button" class="btn btn-ghost export-open" @click="openExport">
          <span class="material-symbols-outlined" aria-hidden="true">download</span>
          <span>ส่งออก Excel</span>
        </button>
        <button type="button" class="btn btn-primary add-open" @click="openAdd">
          <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span>
          <span>เพิ่มพนักงาน</span>
        </button>
        <p v-if="exportNote" class="tip export-status" role="status">{{ exportNote }}</p>
      </div>
    </section>

    <section v-if="results.length" class="card">
      <div class="list-head">
        <span>รหัสพนักงาน</span>
        <span>ชื่อ-สกุล</span>
        <span>แผนก</span>
        <span>ตำแหน่ง</span>
        <span class="col-action">แก้ไข</span>
      </div>

      <div v-for="item in results" :key="item.id" class="list-row">
        <span class="cell code" data-label="รหัส">{{ item.employeeCode || '—' }}</span>
        <span class="cell name" data-label="ชื่อ-สกุล">
          <span class="name-text">
            {{ displayName(item) }}
            <span v-if="props.full && item.isActive === false" class="status-off">ปิดการใช้งาน</span>
          </span>
        </span>
        <span class="cell" data-label="แผนก">{{ departmentName(item.departmentId) }}</span>
        <span class="cell" data-label="ตำแหน่ง">{{ positionName(item.positionId) }}</span>
        <span class="cell cell-action">
          <button type="button" class="btn btn-ghost" @click="openEmployee(item)">แก้ไข</button>
        </span>
      </div>
    </section>

    <p v-else-if="searched && !searching" class="empty">{{ EMPTY_TEXT }}</p>

    <section class="card">
      <h2 class="card-title">รายการแผนกและตำแหน่ง</h2>
      <p class="card-sub">เปลี่ยนชื่อรายการที่ใช้ร่วมกันทั้งระบบ · ไม่มีการลบรายการ</p>
      <p class="warn">
        <span class="material-symbols-outlined" aria-hidden="true">info</span>
        <span>{{ RENAME_NOTE }}</span>
      </p>
      <p class="tip">{{ RENAME_HINT }}</p>

      <AppLoader v-if="catalogLoading" label="กำลังโหลดรายการ…" />
      <p v-else-if="catalogError" class="inline-error" role="alert">{{ catalogError }}</p>

      <p v-if="renameError" class="inline-error" role="alert">{{ renameError }}</p>
      <p v-if="renameMessage" class="inline-ok" role="status">{{ renameMessage }}</p>

      <div v-if="!catalogLoading && !catalogError" class="catalog-grid">
        <div class="catalog-block">
          <h3 class="catalog-title">แผนก <span class="count">{{ catalog.departments.length }}</span></h3>
          <p v-if="!catalog.departments.length" class="tip">ยังไม่มีรายการแผนก</p>
          <ul v-else class="catalog-list">
            <li v-for="dept in catalog.departments" :key="dept.id" class="catalog-item">
              <template v-if="renaming.kind === 'departments' && renaming.id === dept.id">
                <input
                  v-model="renameValue"
                  type="text"
                  class="rename-input"
                  :maxlength="NAME_MAX_LENGTH"
                  aria-label="ชื่อแผนกใหม่"
                  @keyup.enter="submitRename"
                />
                <div class="catalog-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-small"
                    :disabled="!canRename"
                    @click="submitRename"
                  >
                    {{ renameBusy ? 'กำลังบันทึก…' : 'บันทึก' }}
                  </button>
                  <button type="button" class="btn btn-ghost btn-small" :disabled="renameBusy" @click="cancelRename">
                    ยกเลิก
                  </button>
                </div>
              </template>
              <template v-else>
                <span class="catalog-name">{{ dept.name }}</span>
                <button type="button" class="btn btn-ghost btn-small" :data-rename="dept.id" @click="startRename('departments', dept)">
                  เปลี่ยนชื่อ
                </button>
              </template>
            </li>
          </ul>
        </div>

        <div class="catalog-block">
          <h3 class="catalog-title">ตำแหน่ง <span class="count">{{ catalog.positions.length }}</span></h3>
          <p v-if="!catalog.positions.length" class="tip">ยังไม่มีรายการตำแหน่ง</p>
          <ul v-else class="catalog-list">
            <li v-for="pos in catalog.positions" :key="pos.id" class="catalog-item">
              <template v-if="renaming.kind === 'positions' && renaming.id === pos.id">
                <input
                  v-model="renameValue"
                  type="text"
                  class="rename-input"
                  :maxlength="NAME_MAX_LENGTH"
                  aria-label="ชื่อตำแหน่งใหม่"
                  @keyup.enter="submitRename"
                />
                <div class="catalog-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-small"
                    :disabled="!canRename"
                    @click="submitRename"
                  >
                    {{ renameBusy ? 'กำลังบันทึก…' : 'บันทึก' }}
                  </button>
                  <button type="button" class="btn btn-ghost btn-small" :disabled="renameBusy" @click="cancelRename">
                    ยกเลิก
                  </button>
                </div>
              </template>
              <template v-else>
                <span class="catalog-name">{{ pos.name }}</span>
                <button type="button" class="btn btn-ghost btn-small" :data-rename="pos.id" @click="startRename('positions', pos)">
                  เปลี่ยนชื่อ
                </button>
              </template>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <v-dialog
      :model-value="editorOpen"
      max-width="560"
      :persistent="busy"
      @update:model-value="onDialogModel"
      @after-leave="onDialogClosed"
    >
      <v-card v-if="selected" class="editor-card" :class="{ 'is-full': props.full }">
        <div class="dialog-head">
          <div class="dialog-head-text">
            <h2 class="dialog-title">แก้ไขข้อมูลพนักงาน</h2>
            <p class="dialog-sub">
              {{ displayName(selected) }} · {{ selected.employeeCode || '—' }}
            </p>
          </div>
          <button
            type="button"
            class="dialog-close"
            :disabled="busy"
            aria-label="ปิด"
            @click="closeEditor"
          >
            ×
          </button>
        </div>

        <div class="dialog-body">
          <dl class="who">
            <div class="who-row">
              <dt>ชื่อ-สกุล</dt>
              <dd>{{ displayName(selected) }}</dd>
            </div>
            <div class="who-row">
              <dt>รหัสพนักงาน</dt>
              <dd class="code">{{ selected.employeeCode || '—' }}</dd>
            </div>
            <div v-if="props.full && !detailLoading && !detailError" class="who-row">
              <dt>เลขบัตรประชาชน</dt>
              <dd class="who-id">
                <span class="code">{{ revealedId || selected.nationalIdMasked || 'ไม่พร้อมแสดง' }}</span>
                <button
                  v-if="selected.nationalIdMasked && !revealedId"
                  type="button"
                  class="btn btn-ghost btn-small reveal-btn"
                  :disabled="revealing || busy"
                  @click="revealNationalId"
                >
                  <span class="material-symbols-outlined" aria-hidden="true">visibility</span>
                  <span>{{ revealing ? 'กำลังแสดง…' : 'ดูเลขเต็ม' }}</span>
                </button>
                <span v-if="revealedId" class="who-note">
                  การดูเลขเต็มถูกนับเป็นการเข้าถึงหนึ่งครั้งในวันนี้
                </span>
                <span v-else-if="!selected.nationalIdMasked" class="who-note">
                  รายการนี้ยังไม่มีเลขบัตรที่เข้ารหัสด้วยกุญแจของระบบปัจจุบัน
                </span>
              </dd>
            </div>
          </dl>
          <p v-if="revealError" class="inline-error" role="alert">{{ revealError }}</p>

          <AppLoader v-if="detailLoading" label="กำลังโหลดข้อมูลพนักงาน…" />
          <p v-else-if="detailError" class="inline-error" role="alert">{{ detailError }}</p>

          <AppLoader v-if="catalogLoading" label="กำลังโหลดรายการแผนกและตำแหน่ง…" />
          <p v-else-if="catalogError" class="inline-error" role="alert">{{ catalogError }}</p>

          <div v-if="props.full && !detailLoading && !detailError" class="form-grid">
            <label class="field">
              <span class="field-label">รหัสพนักงาน</span>
              <input
                v-model="form.employeeCode"
                type="text"
                maxlength="32"
                autocomplete="off"
                :disabled="saving"
              />
              <span v-if="saveErrors.employeeCode" class="field-error">{{ saveErrors.employeeCode }}</span>
            </label>

            <label class="field">
              <span class="field-label">ชื่อ</span>
              <input
                v-model="form.firstName"
                type="text"
                maxlength="60"
                autocomplete="given-name"
                :disabled="saving"
              />
              <span v-if="saveErrors.firstName" class="field-error">{{ saveErrors.firstName }}</span>
            </label>

            <label class="field">
              <span class="field-label">นามสกุล</span>
              <input
                v-model="form.lastName"
                type="text"
                maxlength="60"
                autocomplete="family-name"
                :disabled="saving"
              />
              <span v-if="saveErrors.lastName" class="field-error">{{ saveErrors.lastName }}</span>
            </label>

            <label class="field">
              <span class="field-label">เลขบัตรประชาชน</span>
              <input
                :value="form.nationalId"
                type="text"
                inputmode="numeric"
                maxlength="13"
                autocomplete="off"
                :disabled="saving"
                :placeholder="selected.nationalIdMasked ? `ปัจจุบัน ${selected.nationalIdMasked} — เว้นว่างหากไม่เปลี่ยน` : 'เลขบัตรประชาชน 13 หลัก'"
                @input="onNationalIdInput"
              />
              <span class="field-hint">{{ NATIONAL_ID_HINT }}</span>
              <span v-if="saveErrors.nationalId" class="field-error">{{ saveErrors.nationalId }}</span>
            </label>

            <label class="field">
              <span class="field-label">อีเมล</span>
              <input
                v-model="form.email"
                type="email"
                inputmode="email"
                autocomplete="email"
                :disabled="saving"
              />
              <span v-if="saveErrors.email" class="field-error">{{ saveErrors.email }}</span>
            </label>

            <label class="field">
              <span class="field-label">เบอร์โทร</span>
              <input
                v-model="form.phone"
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                placeholder="08X-XXX-XXXX"
                :disabled="saving"
              />
              <span v-if="saveErrors.phone" class="field-error">{{ saveErrors.phone }}</span>
            </label>

            <label class="field">
              <span class="field-label">แผนก</span>
              <select v-model="form.departmentId" :disabled="saving || !hasCatalog">
                <option value="" disabled>เลือกแผนก</option>
                <option v-for="dept in catalog.departments" :key="dept.id" :value="dept.id">
                  {{ dept.name }}
                </option>
              </select>
              <span v-if="saveErrors.departmentId" class="field-error">{{ saveErrors.departmentId }}</span>
            </label>

            <label class="field">
              <span class="field-label">ตำแหน่ง <span class="field-hint">(ไม่บังคับ)</span></span>
              <select v-model="form.positionId" :disabled="saving || !hasCatalog">
                <option value="">— ไม่ระบุตำแหน่ง —</option>
                <option v-for="pos in catalog.positions" :key="pos.id" :value="pos.id">
                  {{ pos.name }}
                </option>
              </select>
              <span v-if="saveErrors.positionId" class="field-error">{{ saveErrors.positionId }}</span>
            </label>

            <label class="field">
              <span class="field-label">สถานะ</span>
              <select :value="String(form.isActive)" :disabled="saving" @change="onStatusChange">
                <option value="true">ใช้งาน</option>
                <option value="false">ไม่ใช้งาน</option>
              </select>
              <span v-if="saveErrors.isActive" class="field-error">{{ saveErrors.isActive }}</span>
            </label>
          </div>

          <div v-else-if="!props.full" class="form-grid">
            <label class="field">
              <span class="field-label">แผนก</span>
              <select v-model="form.departmentId" :disabled="saving || !hasCatalog">
                <option value="" disabled>เลือกแผนก</option>
                <option v-for="dept in catalog.departments" :key="dept.id" :value="dept.id">
                  {{ dept.name }}
                </option>
              </select>
            </label>

            <label class="field">
              <span class="field-label">ตำแหน่ง <span class="field-hint">(ไม่บังคับ)</span></span>
              <select v-model="form.positionId" :disabled="saving || !hasCatalog">
                <option value="">— ไม่ระบุตำแหน่ง —</option>
                <option v-for="pos in catalog.positions" :key="pos.id" :value="pos.id">
                  {{ pos.name }}
                </option>
              </select>
            </label>
          </div>

          <p class="note">{{ props.full ? FULL_SAVE_NOTE : LIMITED_SAVE_NOTE }}</p>

          <!-- Resignation: switch off with a confirm, or switch back on. -->
          <section
            v-if="props.full && !detailLoading && !detailError"
            class="lifecycle"
            :class="{ 'is-off': selected.isActive === false }"
            aria-labelledby="lifecycle-title"
          >
            <template v-if="selected.isActive !== false">
              <h3 id="lifecycle-title" class="lifecycle-title">พนักงานลาออก</h3>
              <p v-if="!confirmDeactivate" class="lifecycle-text">
                ปิดการใช้งานเมื่อพนักงานลาออก ข้อมูลจะถูกเก็บไว้ระยะหนึ่งแล้วลบถาวรโดยอัตโนมัติ
              </p>
              <button
                v-if="!confirmDeactivate"
                type="button"
                class="btn btn-danger-ghost deactivate-open"
                :disabled="busy"
                @click="askDeactivate"
              >
                <span class="material-symbols-outlined" aria-hidden="true">logout</span>
                <span>พนักงานลาออก / ปิดการใช้งาน</span>
              </button>

              <div
                v-else
                class="confirm-panel"
                role="group"
                aria-labelledby="confirm-title"
              >
                <p id="confirm-title" class="confirm-title">
                  ยืนยันปิดการใช้งาน {{ selected.employeeCode || '' }}?
                </p>
                <ul class="confirm-points">
                  <li v-for="point in DEACTIVATE_POINTS" :key="point">{{ point }}</li>
                </ul>
                <p class="confirm-fine">
                  ระยะเวลาเก็บข้อมูลตั้งได้ที่หน้า “ตั้งค่าการลา” · การแก้ไขอื่นในฟอร์มนี้จะถูกบันทึกไปพร้อมกัน
                </p>
                <div class="confirm-actions">
                  <button type="button" class="btn btn-ghost deactivate-cancel" :disabled="saving" @click="cancelDeactivate">
                    ไม่ปิดการใช้งาน
                  </button>
                  <button
                    type="button"
                    class="btn btn-danger deactivate-confirm"
                    :disabled="saving"
                    @click="confirmDeactivation"
                  >
                    {{ saving ? 'กำลังปิดการใช้งาน…' : 'ยืนยันปิดการใช้งาน' }}
                  </button>
                </div>
              </div>
            </template>

            <template v-else>
              <h3 id="lifecycle-title" class="lifecycle-title">ปิดการใช้งานแล้ว</h3>
              <p class="lifecycle-text">
                <template v-if="deactivatedText">ปิดการใช้งานเมื่อ {{ deactivatedText }} · </template>
                <template v-if="purgeText">ข้อมูลทั้งหมดของคนนี้จะถูกลบถาวรประมาณ {{ purgeText }}</template>
                <template v-else>ข้อมูลทั้งหมดของคนนี้จะถูกลบถาวรเมื่อครบระยะเวลาที่ตั้งไว้ในหน้า “ตั้งค่าการลา”</template>
              </p>
              <p class="lifecycle-text">เปิดใช้งานอีกครั้งเพื่อยกเลิกการลบ พนักงานจะเข้าสู่ระบบได้ด้วย PIN เดิม</p>
              <button
                type="button"
                class="btn btn-ghost reactivate"
                :disabled="busy"
                @click="reactivate"
              >
                <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span>
                <span>{{ saving ? 'กำลังเปิดใช้งาน…' : 'เปิดใช้งานอีกครั้ง' }}</span>
              </button>
            </template>
          </section>

          <p v-if="saveError" class="inline-error" role="alert">{{ saveError }}</p>

          <!-- Leave quota: closed until asked for, saved on its own button, so the
               profile save below never sends quota values and vice versa. An empty
               value is a real answer (no quota), not zero days. -->
          <section
            v-if="props.full && !detailLoading && !detailError"
            class="quota"
            aria-labelledby="quota-toggle"
          >
            <h3 class="quota-heading">
              <button
                id="quota-toggle"
                type="button"
                class="quota-toggle"
                :aria-expanded="quotaOpen ? 'true' : 'false'"
                aria-controls="quota-panel"
                @click="toggleQuota"
              >
                <span>โควตาวันลา</span>
                <span class="material-symbols-outlined quota-chevron" aria-hidden="true">chevron_right</span>
              </button>
            </h3>

            <div v-if="quotaOpen" id="quota-panel" class="quota-panel">
              <div class="quota-year-row">
                <label class="quota-year-label" for="quota-year">ปี (ค.ศ.)</label>
                <select
                  id="quota-year"
                  v-model.number="quotaYear"
                  class="quota-year"
                  :disabled="quotaLoading || quotaSaving"
                  @change="readQuotas"
                >
                  <option v-for="year in quotaYears" :key="year" :value="year">{{ year }}</option>
                </select>
              </div>

              <AppLoader v-if="quotaLoading" label="กำลังโหลดโควตาวันลา…" />

              <template v-else>
                <p v-if="quotaRows.length === 0 && !quotaError" class="tip">ยังไม่มีประเภทการลาในระบบ</p>

                <div v-else-if="quotaRows.length" class="quota-list">
                  <div v-for="row in quotaRows" :key="row.leaveTypeId" class="quota-row">
                    <label class="quota-name" :for="`quota-${row.leaveTypeId}`">
                      {{ row.name || 'ไม่ระบุประเภท' }}
                    </label>
                    <input
                      :id="`quota-${row.leaveTypeId}`"
                      v-model="row.days"
                      class="quota-input"
                      type="number"
                      min="0"
                      max="366"
                      step="0.5"
                      inputmode="decimal"
                      :disabled="quotaSaving"
                    />
                    <span class="quota-unit">วัน</span>
                  </div>
                </div>

                <p v-if="quotaRows.length" class="tip">เว้นว่างเพื่อไม่กำหนดโควตา ใส่ได้ 0–366 วัน เพิ่มทีละครึ่งวัน</p>
                <p v-if="!quotaValid" class="inline-error" role="alert">{{ QUOTA_DAYS_ERROR }}</p>
                <p v-if="quotaNotice" class="inline-ok" role="status">{{ quotaNotice }}</p>
                <div v-if="quotaError" class="quota-error" role="alert">
                  <p class="inline-error">{{ quotaError }}</p>
                  <p v-if="quotaFix" class="tip">{{ quotaFix }}</p>
                </div>

                <div v-if="quotaRows.length" class="quota-actions">
                  <button
                    type="button"
                    class="btn btn-ghost quota-save"
                    :disabled="quotaSaving || saving || !quotaValid"
                    @click="saveQuotas"
                  >
                    {{ quotaSaving ? 'กำลังบันทึก…' : 'บันทึกโควตาวันลา' }}
                  </button>
                </div>
              </template>
            </div>
          </section>
        </div>

        <div class="dialog-actions">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="closeEditor">
            ยกเลิก
          </button>
          <button type="button" class="btn btn-primary" :disabled="!canSave" @click="saveEmployee">
            {{ saving ? 'กำลังบันทึก…' : 'บันทึก' }}
          </button>
        </div>
      </v-card>
    </v-dialog>

    <HrEmployeeAddDialog
      v-if="props.full && addMounted"
      :open="addOpen"
      :base="props.base"
      :departments="catalog.departments"
      :positions="catalog.positions"
      @close="addOpen = false"
      @created="onCreated"
    />

    <HrEmployeeExportDialog
      v-if="props.full"
      :open="exportOpen"
      :query="query"
      @close="exportOpen = false"
      @exported="onExported"
    />
  </div>
</template>

<style scoped>
/* The dialog is teleported, so it needs the tokens too. */
.manager,
.editor-card {
  --accent: var(--ink);
  --accent-deep: var(--ink);
  --accent-hover: var(--ink-body);
  --wash: var(--scene);
  --control-line: var(--edge);
}

.manager {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card {
  background: var(--paper-raised);
  border: 1px solid var(--line);
  border-radius: 22px;
  padding: 22px;
}

.card-title {
  margin: 0 0 6px;
  font-family: 'Prompt', sans-serif;
  font-size: 20px;
  font-weight: 600;
  color: var(--ink);
}

.card-sub {
  margin: 0 0 14px;
  font-size: 14px;
  color: var(--ink-muted);
  line-height: 1.6;
}

.search {
  display: flex;
  align-items: center;
  gap: 10px;
  /* The input inside fills the row, so the whole row is the target. */
  min-height: 52px;
  color: var(--accent-deep);
  border: 1px solid var(--control-line);
  border-radius: 14px;
  padding: 0 14px;
  background: var(--paper-raised);
}

.search:focus-within {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: var(--motion-focus-offset);
}

.search input {
  flex: 1;
  min-width: 0;
  min-height: 50px;
  border: none;
  outline: none;
  background: transparent;
  font-family: inherit;
  font-size: 16px;
  color: var(--ink);
}

/* The browser's own placeholder grey is #757575, which is under 4.5:1 on a
   light fill. Slate-600 is the placeholder ink the rest of the app uses. */
.search input::placeholder {
  color: var(--ink-muted);
  opacity: 1;
}

.search-icon {
  display: inline-flex;
}

.tip,
.note {
  margin: 10px 0 0;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.warn {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--wash);
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.warn .material-symbols-outlined {
  flex: none;
  font-size: 20px;
}

.empty {
  padding: 16px 18px;
  font-size: 14px;
  color: var(--ink-muted);
}

.inline-error {
  margin: 10px 0 0;
  font-size: 14px;
  color: var(--danger);
}

.inline-ok {
  scroll-margin: 16px;
  margin: 10px 0 0;
  font-size: 14px;
  color: #1c6b3f;
}

.list-head,
.list-row {
  display: grid;
  grid-template-columns: 140px minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr) 84px;
  gap: 10px;
  align-items: center;
  text-align: left;
}

.list-head {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink-muted);
  padding: 4px 6px 10px;
  border-bottom: 1px solid var(--line);
}

.list-row {
  padding: 8px 6px;
  border-bottom: 1px solid var(--line);
  font-size: 15px;
  color: var(--ink);
}

.list-row:last-child {
  border-bottom: none;
}

.cell {
  min-width: 0;
  overflow-wrap: anywhere;
}

.code {
  font-family: 'IBM Plex Sans', ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}

.name {
  font-weight: 600;
  word-break: break-word;
}

/* --- edit dialog --------------------------------------------------------- */

.editor-card {
  width: 100%;
  max-width: 560px;
  max-height: calc(100vh - 32px);
  border-radius: 22px;
  background: var(--paper-raised);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.dialog-head {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--line);
}

.dialog-head-text {
  min-width: 0;
}

.dialog-title {
  margin: 0;
  font-family: var(--font-title);
  font-size: 20px;
  font-weight: 600;
  color: var(--ink);
}

.dialog-sub {
  margin: 4px 0 0;
  font-size: 14px;
  color: var(--ink-muted);
  word-break: break-word;
}

.dialog-close {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid var(--control-line);
  background: var(--paper-raised);
  color: var(--ink);
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}

.dialog-close:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.dialog-body {
  padding: 16px 20px 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.dialog-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 20px 18px;
}

.who {
  margin: 0 0 14px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--wash);
}

.who-row {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 8px;
  font-size: 14px;
  padding: 3px 0;
}

.who-row dt {
  color: var(--ink-muted);
}

.who-row dd {
  margin: 0;
  color: var(--ink);
  font-weight: 600;
  word-break: break-word;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.field-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.field-hint {
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-muted);
}

.field input,
.field select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--control-line);
  border-radius: 12px;
  background: var(--paper-raised);
  font-family: inherit;
  font-size: 16px;
  color: var(--ink);
}

.field input:disabled,
.field select:disabled {
  background: var(--paper);
  color: var(--ink-muted);
}

.field-error {
  font-size: 13px;
  font-weight: 600;
  color: var(--danger);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  border-radius: 999px;
  padding: 8px 16px;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
}

.btn:disabled {
  border-color: transparent;
  background: #ddd5d2;
  color: var(--ink-muted);
  cursor: not-allowed;
}

.btn-primary {
  background: var(--accent);
  color: var(--on-ink);
}

.btn-ghost {
  background: var(--paper-raised);
  border-color: var(--control-line);
  color: var(--accent-deep);
}

.btn-small {
  padding: 8px 12px;
  font-size: 14px;
}

/* --- export, full national ID and leave quota (HR only) ------------------ */

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 16px;
}

.toolbar .export-status {
  flex: 1 1 200px;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.export-open,
.add-open,
.reveal-btn,
.deactivate-open,
.reactivate {
  gap: 8px;
}

.export-open .material-symbols-outlined,
.add-open .material-symbols-outlined,
.reveal-btn .material-symbols-outlined,
.deactivate-open .material-symbols-outlined,
.reactivate .material-symbols-outlined {
  font-size: 20px;
}

/* --- resignation (HR only) ------------------------------------------------ */

.name-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.status-off {
  display: inline-block;
  margin-left: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--paper);
  border: 1px solid var(--edge);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--ink-body);
  white-space: nowrap;
}

.lifecycle {
  margin-top: 16px;
  padding: 14px 16px;
  border: 1px solid rgba(160, 27, 27, 0.28);
  border-radius: 14px;
  background: var(--paper-raised);
}

.lifecycle.is-off {
  border-color: var(--line);
  background: var(--paper);
}

.lifecycle-title {
  margin: 0 0 4px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.lifecycle-text {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-body);
}

.btn-danger-ghost {
  background: var(--paper-raised);
  border-color: rgba(160, 27, 27, 0.55);
  color: var(--danger);
}

.btn-danger {
  background: var(--danger);
  border-color: var(--danger);
  color: var(--on-ink);
}

.confirm-title {
  margin: 0 0 8px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--danger);
}

.confirm-points {
  margin: 0 0 8px;
  padding-left: 20px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-body);
}

.confirm-fine {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.confirm-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

@media (hover: hover) and (pointer: fine) {
  .btn-danger-ghost:hover:not(:disabled) {
    background: var(--danger);
    color: var(--on-ink);
  }

  .btn-danger:hover:not(:disabled) {
    background: #861616;
    border-color: #861616;
  }
}

@media (max-width: 600px) {
  .confirm-actions {
    display: grid;
    grid-template-columns: 1fr;
  }
}

.who-id {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.who-note {
  flex-basis: 100%;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.5;
  color: var(--ink-muted);
}

.quota {
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.quota-heading {
  margin: 0;
}

.quota-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border: none;
  border-radius: 12px;
  background: var(--wash);
  color: var(--ink);
  font-family: 'Prompt', sans-serif;
  font-size: 16px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: box-shadow var(--motion-release) ease;
}

.quota-chevron {
  flex: none;
  font-size: 22px;
  color: var(--accent-deep);
  transition: transform var(--motion-release) ease;
}

.quota-toggle[aria-expanded='true'] .quota-chevron {
  transform: rotate(90deg);
}

.quota-panel {
  padding: 8px 4px 0;
}

.quota-year-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 8px 0 4px;
}

.quota-year-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.quota-year {
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--control-line);
  border-radius: 12px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: 'Prompt', sans-serif;
  font-size: 16px;
  font-weight: 600;
}

.quota-list {
  display: grid;
  gap: 8px;
  padding: 12px 0 4px;
}

.quota-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px auto;
  align-items: center;
  gap: 8px 12px;
  min-height: 44px;
}

.quota-name {
  font-size: 16px;
  line-height: 1.5;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.quota-input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 12px;
  border: 1px solid var(--control-line);
  border-radius: 12px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.quota-input:disabled,
.quota-year:disabled {
  background: var(--paper);
  color: var(--ink-muted);
}

.quota-unit {
  font-size: 14px;
  color: var(--ink-muted);
}

.quota-error .inline-error,
.quota-error .tip {
  margin-top: 8px;
}

.quota-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.btn:focus-visible,
.dialog-close:focus-visible,
.field input:focus-visible,
.field select:focus-visible,
.quota-toggle:focus-visible,
.quota-year:focus-visible,
.quota-input:focus-visible,
.rename-input:focus-visible {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: var(--motion-focus-offset);
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 24px;
  margin-top: 18px;
}

.catalog-block {
  min-width: 0;
}

.catalog-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding-bottom: 10px;
  border-bottom: 2px solid var(--accent);
  font-family: 'Prompt', sans-serif;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.count {
  padding: 1px 10px;
  border-radius: 999px;
  background: var(--wash);
  color: var(--accent-deep);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.catalog-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.catalog-item {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}

.catalog-name {
  font-size: 15px;
  color: var(--ink);
  font-weight: 600;
  word-break: break-word;
  min-width: 0;
}

.catalog-actions {
  display: flex;
  gap: 6px;
}

.rename-input {
  flex: 1;
  min-width: 140px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--accent);
  border-radius: 12px;
  font-family: inherit;
  font-size: 16px;
  color: var(--ink);
}

@media (hover: hover) and (pointer: fine) {
  .btn-ghost:hover:not(:disabled) {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-ink);
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .quota-toggle:hover {
    box-shadow: inset 0 0 0 1px var(--control-line);
  }
}

/* Reduced motion: the chevron lands on its final angle with no turn. */
@media (prefers-reduced-motion: reduce) {
  .quota-toggle,
  .quota-chevron,
  .btn {
    transition: none;
  }
}

@media (max-width: 860px) {
  .form-grid,
  .catalog-grid {
    grid-template-columns: 1fr;
  }

  .list-head {
    display: none;
  }

  .list-row {
    grid-template-columns: 1fr;
    gap: 4px;
    border: 1px solid var(--line);
    border-radius: 12px;
    margin-bottom: 8px;
    padding: 12px;
  }

  .list-row:last-child {
    border-bottom: 1px solid var(--line);
  }

  .cell {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 8px;
  }

  .cell::before {
    content: attr(data-label);
    font-size: 13px;
    color: var(--ink-muted);
    font-weight: 500;
  }

  .cell-action,
  .col-action {
    display: block;
  }

  .cell-action::before {
    content: none;
  }
}

@media (max-width: 600px) {
  .card {
    padding: 16px;
    border-radius: 18px;
  }

  .editor-card {
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
  }

  .dialog-body,
  .dialog-head,
  .dialog-actions {
    padding-left: 14px;
    padding-right: 14px;
  }
}
</style>
