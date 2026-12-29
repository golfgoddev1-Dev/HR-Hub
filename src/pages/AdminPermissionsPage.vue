<script setup>
// System-admin only page: search one employee and set the four permission flags
// that exist in this system. All rules live in src/lib/admin-permissions.js; this
// file is the screen: a debounced search, four switches, a confirm step before
// the system admin flag is switched off, and a save that only runs on a change.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  MIN_SEARCH_LENGTH,
  PERMISSION_FIELDS,
  SEARCH_DEBOUNCE_MS,
  buildPermissionSearchUrl,
  changedFlags,
  emptyPermissionFlags,
  hasPermissionChanges,
  isSearchable,
  permissionToggleBody,
  requiresSystemAdminConfirm,
  searchResultRows,
} from '../lib/admin-permissions.js'
import { showNow } from '../lib/scroll-into-view.js'
import { invalidateAdminOverview, invalidateSession } from '../lib/shared-data.js'

const LOAD_ERROR = 'ค้นหาไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'บันทึกสิทธิ์ไม่สำเร็จ กรุณาลองใหม่'
const SAVED_MESSAGE = 'บันทึกสิทธิ์แล้ว'

const query = ref('')
const results = ref([])
const searching = ref(false)
const searched = ref(false)
const searchError = ref('')

const selected = ref(null)
const saved = ref(null)
const draft = ref(null)
const loadingPerson = ref(false)
const saving = ref(false)
const pendingSystemOff = ref(false)
const statusMessage = ref('')
const errorMessage = ref('')

const personCard = ref(null)
const confirmBox = ref(null)
let debounceTimer = null
let searchTicket = 0

const canSearch = computed(() => isSearchable(query.value))
const hasChanges = computed(() =>
  Boolean(saved.value) && hasPermissionChanges(saved.value, draft.value)
)
const canSave = computed(
  () =>
    Boolean(selected.value) &&
    !saving.value &&
    !loadingPerson.value &&
    !pendingSystemOff.value &&
    hasChanges.value
)

// 300 ms after the last keystroke; a shorter query clears the list instead of
// asking the API for something it would refuse.
watch(query, () => {
  window.clearTimeout(debounceTimer)
  resetMessages()
  if (!isSearchable(query.value)) {
    // An answer still on its way belongs to a longer query.
    searchTicket += 1
    results.value = []
    searched.value = false
    searchError.value = ''
    searching.value = false
    return
  }
  debounceTimer = window.setTimeout(runSearch, SEARCH_DEBOUNCE_MS)
})

function resetMessages() {
  statusMessage.value = ''
  errorMessage.value = ''
}

async function runSearch() {
  const ticket = ++searchTicket
  searching.value = true
  searchError.value = ''

  try {
    const response = await fetch(buildPermissionSearchUrl(query.value), {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (ticket !== searchTicket) return

    if (!response.ok || data.ok !== true) {
      results.value = []
      searched.value = false
      searchError.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }

    results.value = searchResultRows(data.results)
    searched.value = true
  } catch {
    if (ticket !== searchTicket) return
    results.value = []
    searched.value = false
    searchError.value = LOAD_ERROR
  } finally {
    if (ticket === searchTicket) searching.value = false
  }
}

async function select(person) {
  if (!person || loadingPerson.value) return
  loadingPerson.value = true
  resetMessages()

  try {
    const response = await fetch(`/api/admin/permissions/${encodeURIComponent(person.id)}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }

    selected.value = data.employee
    saved.value = { ...emptyPermissionFlags(), ...data.employee.flags }
    draft.value = { ...saved.value }
    // Only now: until the new person is in, the open question still belongs to the old draft.
    pendingSystemOff.value = false
    // On a phone the person opens below the list.
    showNow(personCard)
  } catch {
    errorMessage.value = LOAD_ERROR
  } finally {
    loadingPerson.value = false
  }
}

// Switching the system admin flag off shows the confirm block first; every
// other switch applies to the draft immediately.
function onToggle(key, checked) {
  if (!draft.value) return
  resetMessages()

  const next = { ...draft.value, [key]: checked === true }
  if (requiresSystemAdminConfirm(draft.value, next)) {
    draft.value = next
    pendingSystemOff.value = true
    showNow(confirmBox).then(() => confirmBox.value?.focus({ preventScroll: true }))
    return
  }

  draft.value = next
  // Turning it back on answers the open question.
  if (key === 'systemAdmin' && checked === true) pendingSystemOff.value = false
}

// The confirm block disappears with its buttons, so focus goes back to the switch.
function focusSwitch() {
  document.getElementById('permission-systemAdmin')?.focus()
}

function confirmSystemOff() {
  pendingSystemOff.value = false
  focusSwitch()
}

function cancelSystemOff() {
  if (draft.value) draft.value = { ...draft.value, systemAdmin: true }
  pendingSystemOff.value = false
  focusSwitch()
}

function resetDraft() {
  if (saved.value) draft.value = { ...saved.value }
  pendingSystemOff.value = false
  resetMessages()
}

async function save() {
  if (!canSave.value) return
  saving.value = true
  resetMessages()

  try {
    const response = await fetch(
      `/api/admin/permissions/${encodeURIComponent(selected.value.id)}`,
      {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(permissionToggleBody(draft.value)),
      }
    )
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }

    if (data.employee) {
      selected.value = data.employee
      saved.value = { ...emptyPermissionFlags(), ...data.employee.flags }
    } else {
      saved.value = { ...draft.value }
    }
    draft.value = { ...saved.value }
    pendingSystemOff.value = false
    statusMessage.value = SAVED_MESSAGE
    // The edited user's role rights changed, so the cached session (and the
    // admin landing counts) must be read again by their next page.
    invalidateSession()
    invalidateAdminOverview()
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

onBeforeUnmount(() => window.clearTimeout(debounceTimer))
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">จัดการสิทธิ์ผู้ใช้</h1>
      <p class="sub">
        ค้นหาพนักงาน แล้วเปิดหรือปิดสิทธิ์ทีละเรื่อง มีผลทันทีเมื่อผู้ใช้คนนั้นเปิดหน้าถัดไป
      </p>
    </header>

    <div class="console">
      <section class="card search" aria-label="ค้นหาพนักงาน">
        <label class="form-label" for="permission-search">ค้นหาพนักงาน</label>
        <input
          id="permission-search"
          v-model="query"
          class="form-control"
          type="search"
          autocomplete="off"
          placeholder="ชื่อ หรือรหัสพนักงาน"
          aria-describedby="permission-search-state"
        />

        <div id="permission-search-state">
          <p v-if="searchError" class="form-error" role="alert">{{ searchError }}</p>
          <p v-else class="form-hint" role="status">
            <template v-if="searching">กำลังค้นหา…</template>
            <template v-else-if="searched && results.length === 0">ไม่พบพนักงานที่ตรงกับคำค้น</template>
            <template v-else-if="results.length > 0">พบ {{ results.length }} คน</template>
            <template v-else>พิมพ์อย่างน้อย {{ MIN_SEARCH_LENGTH }} ตัวอักษรเพื่อค้นหา</template>
          </p>
        </div>

        <ul v-if="results.length > 0" class="results">
          <li v-for="person in results" :key="person.id">
            <button
              type="button"
              class="result"
              :aria-pressed="selected !== null && selected.id === person.id"
              :disabled="saving"
              @click="select(person)"
            >
              <span class="result-name">{{ person.fullName || '—' }}</span>
              <span class="result-meta">{{ person.employeeCode || '—' }}, {{ person.departmentName || '—' }}</span>
              <span v-if="person.isActive === false" class="chip-off">ปิดใช้งาน</span>
            </button>
          </li>
        </ul>
        <p v-if="!selected && errorMessage" class="form-error" role="alert">{{ errorMessage }}</p>
      </section>

      <section
        v-if="selected && draft"
        ref="personCard"
        class="card person"
        :aria-busy="loadingPerson ? 'true' : 'false'"
        aria-labelledby="person-name"
      >
        <div class="person-head">
          <div class="person-text">
            <h2 id="person-name" class="person-name">{{ selected.fullName || '—' }}</h2>
            <p class="person-meta">{{ selected.employeeCode || '—' }}, {{ selected.departmentName || '—' }}</p>
          </div>
          <span v-if="selected.isActive === false" class="chip-off">ปิดใช้งาน</span>
        </div>

        <p v-if="selected.isActive === false" class="form-alert alert-warn">
          พนักงานคนนี้ปิดใช้งานอยู่ จึงเพิ่มสิทธิ์ใหม่ไม่ได้ (ถอดสิทธิ์เดิมได้)
        </p>

        <div class="switches">
          <label
            v-for="field in PERMISSION_FIELDS"
            :key="field.key"
            class="switch-row"
            :for="`permission-${field.key}`"
          >
            <span class="material-symbols-outlined switch-icon" aria-hidden="true">{{ field.icon }}</span>
            <span class="switch-text">
              <span class="switch-title">{{ field.label }}</span>
              <span class="switch-desc">{{ field.description }}</span>
            </span>
            <span class="switch-control">
              <input
                :id="`permission-${field.key}`"
                class="switch-input"
                type="checkbox"
                role="switch"
                :checked="draft[field.key] === true"
                :disabled="saving || loadingPerson"
                @change="onToggle(field.key, $event.target.checked)"
              />
              <span class="switch-track" aria-hidden="true"><span class="switch-knob"></span></span>
            </span>
          </label>
        </div>

        <div
          v-if="pendingSystemOff"
          ref="confirmBox"
          class="form-alert alert-warn confirm"
          role="group"
          tabindex="-1"
          aria-labelledby="confirm-text"
        >
          <p id="confirm-text" class="confirm-text">
            ยืนยันถอดสิทธิ์ “ผู้ดูแลระบบ” ของ {{ selected.fullName || 'พนักงานคนนี้' }}?
            ผู้ใช้จะไม่สามารถเข้าถึงหน้าผู้ดูแลได้อีก
          </p>
          <div class="actions">
            <button type="button" class="form-btn form-btn--danger" @click="confirmSystemOff">
              ยืนยันถอดสิทธิ์
            </button>
            <button type="button" class="form-btn" @click="cancelSystemOff">ยกเลิก</button>
          </div>
        </div>

        <p v-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>
        <p v-if="statusMessage" class="saved" role="status">{{ statusMessage }}</p>

        <div class="actions">
          <button type="button" class="form-btn form-btn--primary" :disabled="!canSave" @click="save">
            {{ saving ? 'กำลังบันทึก…' : 'บันทึกสิทธิ์' }}
          </button>
          <button type="button" class="form-btn" :disabled="saving || !hasChanges" @click="resetDraft">
            ยกเลิกการแก้ไข
          </button>
        </div>
      </section>

      <p v-else class="card idle">
        {{ loadingPerson ? 'กำลังโหลดสิทธิ์…' : 'เลือกพนักงานจากผลค้นหา เพื่อดูและแก้สิทธิ์ของคนนั้น' }}
      </p>
    </div>
  </main>
</template>

<style scoped>
.material-symbols-outlined {
  font: normal normal 20px/1 'Material Symbols Outlined';
  letter-spacing: normal;
  text-transform: none;
  white-space: nowrap;
  direction: ltr;
  font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
}

.content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 1120px;
  min-width: 0;
  margin: 0 auto;
  padding: 12px 0 64px;
}

.sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 16px;
  line-height: 1.6;
}


/* Find on the left, change on the right; a phone reads them in that order. */
.console {
  display: grid;
  grid-template-columns: minmax(0, 320px) minmax(0, 1fr);
  align-items: start;
  gap: 16px;
}

.card {
  min-width: 0;
  margin: 0;
  padding: 24px;
  border-radius: 20px;
}

.results {
  display: grid;
  gap: 4px;
  margin: 12px -12px -8px;
  padding: 0;
  list-style: none;
}

.result {
  display: grid;
  gap: 2px;
  justify-items: start;
  width: 100%;
  min-height: 56px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: transparent;
  color: var(--ink);
  font-family: inherit;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.result[aria-pressed='true'] {
  border-color: var(--ink);
  background: var(--paper-raised);
}

.result:disabled {
  cursor: not-allowed;
}

.result-name {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.result-meta,
.person-meta {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.chip-off {
  padding: 4px 12px;
  border-radius: 999px;
  background: #f1f1f1;
  color: #5f5f5f;
  font-size: 14px;
  font-weight: 600;
}

.idle {
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.person-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px 16px;
  margin-bottom: 12px;
}

.person-text {
  min-width: 0;
}

.person-name {
  margin: 0;
  font: 600 20px/1.35 'Prompt', sans-serif;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.switches {
  margin-bottom: 20px;
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 72px;
  padding: 12px 0;
  border-top: 1px solid var(--line);
  color: var(--ink);
  cursor: pointer;
}

.switch-icon {
  flex: none;
  font-size: 24px;
}

.switch-text {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
}

.switch-title {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.switch-desc {
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.switch-control {
  position: relative;
  flex: none;
  width: 52px;
  height: 30px;
}

.switch-input {
  position: absolute;
  inset: -7px 0;
  width: 100%;
  height: 44px;
  margin: 0;
  /* Seen through, not removed: the track below draws it. */
  opacity: 0.001;
  cursor: pointer;
}

.switch-track {
  display: block;
  pointer-events: none;
  height: 30px;
  padding: 3px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: #ddd5d2;
}

.switch-knob {
  display: block;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--ink-muted);
}

.switch-input:checked + .switch-track {
  border-color: var(--ink);
  background: var(--ink);
}

.switch-input:checked + .switch-track .switch-knob {
  background: var(--on-ink);
  transform: translateX(22px);
}

.switch-input:focus-visible + .switch-track {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: 2px;
}

.switch-input:disabled {
  cursor: not-allowed;
}

.switch-input:disabled + .switch-track {
  opacity: 0.55;
}

/* Clear of the phone's bottom menu. */
.confirm {
  scroll-margin-bottom: 120px;
}

.confirm-text {
  margin: 0 0 12px;
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.saved {
  margin: 0 0 16px;
  padding: 12px 16px;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  font-weight: 600;
}

@media (hover: hover) and (pointer: fine) {
  .result:not(:disabled):hover {
    background: var(--paper-raised);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .switch-knob {
    transition: transform var(--motion-release) var(--motion-ease);
  }
}

@media (max-width: 860px) {
  .console {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 480px) {
  .card {
    padding: 18px;
  }

  .actions .form-btn {
    width: 100%;
  }
}
</style>
