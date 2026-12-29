<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { showNow } from '../lib/scroll-into-view.js'

const MIN_SEARCH_LENGTH = 2
const SEARCH_DEBOUNCE_MS = 300
const SEARCH_HINT = 'แสดงไม่เกิน 10 รายการ เฉพาะพนักงานที่ใช้งานอยู่และยังไม่อยู่ในรายชื่อนี้'
const LOAD_ERROR_MESSAGE = 'โหลดรายชื่อไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR_MESSAGE = 'ไม่สามารถบันทึกได้ กรุณาลองใหม่'

const members = ref([])
const loadingMembers = ref(true)
const loadError = ref('')
const addError = ref('')
const removeError = ref('')
const notice = ref('')
const noticeEl = ref(null)
const addTitle = ref(null)
const rosterTitle = ref(null)
const searchQuery = ref('')
const searchResults = ref([])
const searchLoading = ref(false)
const searchError = ref('')
const hasSearched = ref(false)
const addBusyId = ref('')
const removeBusyId = ref('')
// One change at a time: the reload after an add would bring back a row removed meanwhile.
const rosterBusy = computed(() => addBusyId.value !== '' || removeBusyId.value !== '')

let debounceId = null
let searchSeq = 0

const memberCount = computed(() => members.value.length)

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

async function loadMembers() {
  // A reload after adding keeps the list on screen.
  loadingMembers.value = members.value.length === 0
  loadError.value = ''
  try {
    const { ok, data } = await requestJson('GET', '/api/meeting/roster')
    if (!ok || data.ok !== true) {
      loadError.value = LOAD_ERROR_MESSAGE
      return
    }
    members.value = Array.isArray(data.members) ? data.members : []
  } catch {
    loadError.value = LOAD_ERROR_MESSAGE
  } finally {
    loadingMembers.value = false
  }
}

async function runSearch(term) {
  const seq = ++searchSeq
  searchLoading.value = true
  searchError.value = ''
  try {
    const params = new URLSearchParams({ q: term })
    const { ok, data } = await requestJson('GET', `/api/meeting/roster/search?${params.toString()}`)
    if (seq !== searchSeq) return
    if (!ok || data.ok !== true) {
      searchResults.value = []
      searchError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR_MESSAGE
      return
    }
    searchResults.value = Array.isArray(data.results) ? data.results : []
    hasSearched.value = true
  } catch {
    if (seq !== searchSeq) return
    searchResults.value = []
    searchError.value = SAVE_ERROR_MESSAGE
  } finally {
    if (seq === searchSeq) searchLoading.value = false
  }
}

// The pressed row leaves its list, so focus would fall to <body>. The heading takes
// it, not the search field, which would open the keyboard on a phone.
async function keepFocus(target) {
  await nextTick()
  target.value?.focus({ preventScroll: true })
}

async function addMember(candidate) {
  if (rosterBusy.value) return
  addBusyId.value = candidate.employeeId
  addError.value = ''
  notice.value = ''
  try {
    const { ok, data } = await requestJson('POST', '/api/meeting/roster/add', {
      employeeId: candidate.employeeId,
    })
    if (!ok || data.ok !== true) {
      addError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR_MESSAGE
      return
    }
    searchResults.value = searchResults.value.filter((item) => item.employeeId !== candidate.employeeId)
    notice.value = `เพิ่ม ${candidate.fullName} แล้ว`
    keepFocus(addTitle)
    await loadMembers()
    showNow(noticeEl)
  } catch {
    addError.value = SAVE_ERROR_MESSAGE
  } finally {
    addBusyId.value = ''
  }
}

async function removeMember(member) {
  if (rosterBusy.value) return
  removeBusyId.value = member.employeeId
  removeError.value = ''
  notice.value = ''
  try {
    const { ok, data } = await requestJson('POST', '/api/meeting/roster/remove', {
      employeeId: member.employeeId,
    })
    if (!ok || data.ok !== true) {
      removeError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR_MESSAGE
      return
    }
    members.value = members.value.filter((item) => item.employeeId !== member.employeeId)
    notice.value = `นำ ${member.fullName} ออกแล้ว`
    keepFocus(rosterTitle)
    showNow(noticeEl)
  } catch {
    removeError.value = SAVE_ERROR_MESSAGE
  } finally {
    removeBusyId.value = ''
  }
}

watch(searchQuery, (value) => {
  if (debounceId) clearTimeout(debounceId)
  searchSeq += 1
  searchError.value = ''
  hasSearched.value = false

  const term = value.trim()
  if (term.length < MIN_SEARCH_LENGTH) {
    searchResults.value = []
    searchLoading.value = false
    return
  }

  debounceId = setTimeout(() => {
    debounceId = null
    runSearch(term)
  }, SEARCH_DEBOUNCE_MS)
})

onBeforeUnmount(() => {
  if (debounceId) clearTimeout(debounceId)
})

loadMembers()
</script>

<template>
  <main class="page-main paper-page">
    <RouterLink to="/meeting/controller" class="back-link">
      <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      กลับหน้าหลัก
    </RouterLink>

    <div class="page-head">
      <h1 class="form-title">รายชื่อผู้เข้าประชุม</h1>
      <p class="sub">จัดการรายชื่อที่ใช้ลงทะเบียนของแต่ละรอบประชุม</p>
      <p class="form-hint">รายชื่อนี้ใช้กับทั้งประชุมหัวหน้างานและประชุม Monthly</p>
    </div>

    <p v-if="notice" ref="noticeEl" class="notice" role="status">{{ notice }}</p>

    <div class="panels">
      <section class="card">
        <div class="card-head">
          <h2 ref="rosterTitle" class="card-title" tabindex="-1">รายชื่อที่ใช้งานอยู่</h2>
          <span class="count-tag">{{ memberCount }} คน</span>
        </div>

        <p v-if="removeError" class="form-alert" role="alert">{{ removeError }}</p>

        <AppLoader v-if="loadingMembers" label="กำลังโหลดรายชื่อ…" />

        <div v-else-if="loadError">
          <p class="form-alert" role="alert">{{ loadError }}</p>
          <button type="button" class="form-btn" @click="loadMembers">ลองใหม่</button>
        </div>

        <p v-else-if="!members.length" class="empty-text">ยังไม่มีรายชื่อในรอบนี้</p>

        <TransitionGroup v-else tag="ul" name="row" class="list">
          <li v-for="member in members" :key="member.employeeId" class="row">
              <div class="row-info">
                <span class="row-name">{{ member.fullName }}</span>
                <span class="row-sub">
                  <span class="row-code">{{ member.employeeCode }}</span>
                  · {{ member.departmentName }} · {{ member.positionName }}
                </span>
              </div>
              <button
                type="button"
                class="form-btn form-btn--danger row-btn"
                :disabled="rosterBusy"
                :aria-label="`นำออก ${member.fullName}`"
                @click="removeMember(member)"
              >
                {{ removeBusyId === member.employeeId ? 'กำลังนำออก…' : 'นำออก' }}
              </button>
          </li>
        </TransitionGroup>
      </section>

      <section class="card">
        <h2 ref="addTitle" class="card-title add-title" tabindex="-1">เพิ่มพนักงาน</h2>

        <label class="form-label" for="roster-search">ค้นหาพนักงาน</label>
        <input
          id="roster-search"
          v-model="searchQuery"
          class="form-control"
          type="text"
          placeholder="ชื่อหรือรหัสพนักงาน"
          autocomplete="off"
          aria-describedby="roster-search-hint"
        />
        <p id="roster-search-hint" class="form-hint">{{ SEARCH_HINT }}</p>
        <p v-if="searchError" class="form-error" role="alert">{{ searchError }}</p>
        <p v-if="addError" class="form-error" role="alert">{{ addError }}</p>

        <AppLoader v-if="searchLoading" label="กำลังค้นหา…" />

        <TransitionGroup v-else-if="searchResults.length" tag="ul" name="row" class="list results">
          <li v-for="candidate in searchResults" :key="candidate.employeeId" class="row">
              <div class="row-info">
                <span class="row-name">{{ candidate.fullName }}</span>
                <span class="row-sub">
                  <span class="row-code">{{ candidate.employeeCode }}</span>
                  · {{ candidate.departmentName }} · {{ candidate.positionName }}
                </span>
              </div>
              <button
                type="button"
                class="form-btn row-btn"
                :disabled="rosterBusy"
                :aria-label="`เพิ่ม ${candidate.fullName}`"
                @click="addMember(candidate)"
              >
                {{ addBusyId === candidate.employeeId ? 'กำลังเพิ่ม…' : 'เพิ่ม' }}
              </button>
          </li>
        </TransitionGroup>

        <p v-else-if="hasSearched" class="empty-text" role="status">ไม่พบพนักงานที่ตรงกัน</p>
      </section>
    </div>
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

.notice {
  /* It is scrolled to while still rising, so the rise counts too. */
  scroll-margin: calc(var(--motion-rise) + 16px) 16px 16px;
  margin: 0;
  padding: 12px 16px;
  border: 1px solid #1c6b3f;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  line-height: 1.6;
}

.panels {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
  gap: 16px;
  align-items: start;
}

.card {
  min-width: 0;
  padding: 20px;
  border-radius: 20px;
}

.card-title {
  margin: 0;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-bottom: 16px;
}

.count-tag {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--scene);
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.add-title {
  margin-bottom: 16px;
}

.list {
  position: relative;
  max-height: 560px;
  margin: 0;
  padding: 0;
  overflow-x: hidden;
  overflow-y: auto;
  list-style: none;
}

.results {
  margin-top: 12px;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 4px;
  border-top: 1px solid var(--line);
}

.row:first-child {
  border-top: 0;
}

.row-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.row-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.row-sub {
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.row-code {
  font-variant-numeric: tabular-nums;
}

.row-btn {
  flex: none;
  min-height: 44px;
  padding: 0 18px;
  font-size: 15px;
}

.empty-text {
  margin: 12px 0;
  font-size: 15px;
  color: var(--ink-muted);
}

@media (prefers-reduced-motion: no-preference) {
  .row-enter-active {
    transition: opacity var(--motion-hover) var(--motion-ease), transform var(--motion-hover) var(--motion-ease);
  }

  .row-leave-active {
    transition: opacity var(--motion-release) ease, transform var(--motion-release) ease;
  }

  .row-enter-from,
  .row-leave-to {
    opacity: 0.001;
    transform: translate3d(0, 8px, 0);
  }
}

@media (max-width: 1023px) {
  .panels {
    grid-template-columns: minmax(0, 1fr);
  }

  .list {
    max-height: 420px;
  }
}
</style>
