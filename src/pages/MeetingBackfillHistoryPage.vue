<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { showNow } from '../lib/scroll-into-view.js'
import AppLoader from '../components/AppLoader.vue'

const LOAD_ERROR = 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่'

const tab = ref('rounds') // rounds | person
const meta = ref({ types: [], departments: [], positions: [], statuses: [], shifts: [] })
const errorMessage = ref('')

const filters = reactive({
  year: '',
  month: '',
  from: '',
  to: '',
  type: '',
  location: '',
  dept: '',
  position: '',
  status: '',
  shift: '',
})

const roundsState = reactive({ page: 1, hasMore: false, rows: [], loading: false })

const personQuery = ref('')
const people = ref([])
const peopleError = ref('')
const peopleBusy = ref(false)
const person = ref(null)
const personState = reactive({ page: 1, hasMore: false, items: [], loading: false })

const filterQuery = computed(() => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    const text = String(value ?? '').trim()
    if (text !== '') params.set(key, text)
  }
  return params
})

const exportHref = computed(() => {
  const params = new URLSearchParams(filterQuery.value)
  if (person.value) params.set('employeeId', person.value.id)
  const query = params.toString()
  return `/api/meeting/backfill/history/export${query ? `?${query}` : ''}`
})

async function loadMeta() {
  try {
    const response = await fetch('/api/meeting/backfill/meta', { credentials: 'same-origin' })
    const data = await response.json().catch(() => ({}))
    if (response.ok && data.ok === true) meta.value = data
  } catch {
    meta.value = { types: [], departments: [], positions: [], statuses: [], shifts: [] }
  }
}

async function loadRounds(page = 1) {
  roundsState.loading = true
  errorMessage.value = ''
  try {
    const params = new URLSearchParams(filterQuery.value)
    params.set('page', String(page))
    const response = await fetch(`/api/meeting/backfill/history/rounds?${params.toString()}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    roundsState.rows = data.rounds ?? []
    roundsState.page = data.page ?? page
    roundsState.hasMore = data.hasMore === true
    if (data.departments?.length) meta.value = { ...meta.value, departments: data.departments, positions: data.positions ?? meta.value.positions }
    if (data.types?.length) meta.value = { ...meta.value, types: data.types }
  } catch {
    errorMessage.value = LOAD_ERROR
  } finally {
    roundsState.loading = false
  }
}

async function searchPeople() {
  if (peopleBusy.value) return
  peopleError.value = ''
  people.value = []
  if (personQuery.value.trim().length < 2) {
    peopleError.value = 'กรุณาพิมพ์อย่างน้อย 2 ตัวอักษร'
    return
  }
  peopleBusy.value = true
  try {
    const params = new URLSearchParams({ q: personQuery.value.trim() })
    const response = await fetch(`/api/meeting/backfill/history/people?${params.toString()}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      peopleError.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    people.value = data.people ?? []
    if (people.value.length === 0) peopleError.value = 'ไม่พบพนักงานที่ค้นหา'
  } catch {
    peopleError.value = LOAD_ERROR
  } finally {
    peopleBusy.value = false
  }
}

async function loadPerson(page = 1) {
  if (!person.value) return
  personState.loading = true
  errorMessage.value = ''
  try {
    const params = new URLSearchParams(filterQuery.value)
    params.set('employeeId', person.value.id)
    params.set('page', String(page))
    const response = await fetch(`/api/meeting/backfill/history/employee?${params.toString()}`, {
      credentials: 'same-origin',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    personState.items = data.items ?? []
    personState.page = data.page ?? page
    personState.hasMore = data.hasMore === true
  } catch {
    errorMessage.value = LOAD_ERROR
  } finally {
    personState.loading = false
  }
}

const personTitle = ref(null)

function choosePerson(entry) {
  person.value = entry
  loadPerson(1)
  showNow(personTitle)
}

function applyFilters() {
  loadRounds(1)
  if (person.value) loadPerson(1)
}

function clearFilters() {
  for (const key of Object.keys(filters)) filters[key] = ''
  loadRounds(1)
  if (tab.value === 'person' && person.value) loadPerson(1)
}

watch(tab, (value) => {
  if (value === 'rounds') loadRounds(1)
})

onMounted(async () => {
  await loadMeta()
  await loadRounds(1)
})
</script>

<template>
      <main class="page-main paper-page">
        <div class="page-head">
          <div>
            <h1 class="form-title">ข้อมูลย้อนหลัง</h1>
            <p class="sub">
              สรุปการประชุมย้อนหลังรายรอบและรายคน พร้อมตัวกรองและส่งออกเป็นไฟล์ Excel ที่นำกลับเข้าได้
            </p>
          </div>
          <a class="form-btn" :href="exportHref">
            <span class="material-symbols-outlined" aria-hidden="true">download</span>
            ส่งออก Excel ตามตัวกรอง
          </a>
        </div>

        <section class="card">
          <h2 class="card-title">ตัวกรอง</h2>
          <div class="filter-grid">
            <label class="field">
              <span class="form-label">ปี (ค.ศ.)</span>
              <input class="form-control" v-model="filters.year" type="number" min="2000" max="2200" placeholder="2026" />
            </label>
            <label class="field">
              <span class="form-label">เดือน</span>
              <input class="form-control" v-model="filters.month" type="month" />
            </label>
            <label class="field">
              <span class="form-label">ตั้งแต่วันที่</span>
              <input class="form-control" v-model="filters.from" type="date" />
            </label>
            <label class="field">
              <span class="form-label">ถึงวันที่</span>
              <input class="form-control" v-model="filters.to" type="date" />
            </label>
            <label class="field">
              <span class="form-label">ประเภท</span>
              <select class="form-control" v-model="filters.type">
                <option value="">ทั้งหมด</option>
                <option v-for="type in meta.types" :key="type.code" :value="type.code">{{ type.name }}</option>
              </select>
            </label>
            <label class="field">
              <span class="form-label">สถานที่</span>
              <input class="form-control" v-model="filters.location" type="text" maxlength="120" />
            </label>
            <label class="field">
              <span class="form-label">แผนก</span>
              <select class="form-control" v-model="filters.dept">
                <option value="">ทั้งหมด</option>
                <option v-for="dept in meta.departments" :key="dept.id" :value="dept.id">{{ dept.name }}</option>
              </select>
            </label>
            <label class="field">
              <span class="form-label">ระดับ</span>
              <select class="form-control" v-model="filters.position">
                <option value="">ทั้งหมด</option>
                <option v-for="position in meta.positions" :key="position.id" :value="position.id">{{ position.name }}</option>
              </select>
            </label>
            <label class="field">
              <span class="form-label">สถานะ</span>
              <select class="form-control" v-model="filters.status">
                <option value="">ทั้งหมด</option>
                <option v-for="status in meta.statuses" :key="status.code" :value="status.code">{{ status.label }}</option>
              </select>
            </label>
            <label class="field">
              <span class="form-label">กะ (ลาประชุม)</span>
              <select class="form-control" v-model="filters.shift">
                <option value="">ทั้งหมด</option>
                <option v-for="shift in meta.shifts" :key="shift" :value="shift">{{ shift }}</option>
              </select>
            </label>
          </div>

          <div class="actions">
            <button type="button" class="form-btn form-btn--primary" :disabled="roundsState.loading" @click="applyFilters">
              {{ roundsState.loading ? 'กำลังโหลด…' : 'ใช้ตัวกรอง' }}
            </button>
            <button type="button" class="form-btn" :disabled="roundsState.loading" @click="clearFilters">ล้างตัวกรอง</button>
            <span class="page-note">ค่าเริ่มต้นไม่กรองวันที่ และแสดงทีละ 20 รอบ</span>
          </div>
        </section>

        <p v-if="errorMessage" class="form-alert page-alert" role="alert">{{ errorMessage }}</p>

        <div class="tab-row" role="group" aria-label="มุมมองข้อมูล">
          <button type="button" class="tab" :class="{ 'tab-active': tab === 'rounds' }" :aria-pressed="tab === 'rounds'" @click="tab = 'rounds'">
            สรุปรายรอบ
          </button>
          <button type="button" class="tab" :class="{ 'tab-active': tab === 'person' }" :aria-pressed="tab === 'person'" @click="tab = 'person'">
            ประวัติรายคน
          </button>
        </div>

        <section v-if="tab === 'rounds'" class="card">
          <h2 class="card-title">สรุปรายรอบ</h2>
          <div class="table-wrap" :aria-busy="roundsState.loading">
            <table class="table">
              <thead>
                <tr>
                  <th>วันที่</th><th>ประเภท</th><th>เวลา</th><th>สถานที่</th>
                  <th>เข้าร่วม</th><th>ลาประชุม (A/B)</th><th>ไม่เข้าร่วม</th><th>ติดงานด่วน</th><th>รวม</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="round in roundsState.rows" :key="round.id">
                  <td>{{ round.date || '—' }}</td>
                  <td>{{ round.typeName || '—' }}</td>
                  <td>{{ round.time || '—' }}</td>
                  <td>{{ round.location || '—' }}</td>
                  <td>{{ round.counts.attended }}</td>
                  <td>{{ round.counts.leave }} ({{ round.counts.leaveShift['กะ A'] }}/{{ round.counts.leaveShift['กะ B'] }})</td>
                  <td>{{ round.counts.not_attended }}</td>
                  <td>{{ round.counts.urgent_busy }}</td>
                  <td>{{ round.counts.total }}</td>
                </tr>
                <tr v-if="roundsState.rows.length === 0">
                  <td colspan="9" class="table-empty"><AppLoader v-if="roundsState.loading" /><template v-else>ไม่พบข้อมูลตามตัวกรอง</template></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="actions">
            <button type="button" class="form-btn pager" :disabled="roundsState.page <= 1" @click="roundsState.loading || loadRounds(roundsState.page - 1)">ก่อนหน้า</button>
            <span class="page-note" role="status">{{ roundsState.loading ? 'กำลังโหลด…' : `หน้า ${roundsState.page}` }}</span>
            <button type="button" class="form-btn pager" :disabled="!roundsState.hasMore" @click="roundsState.loading || loadRounds(roundsState.page + 1)">ถัดไป</button>
          </div>
        </section>

        <section v-else class="card">
          <h2 class="card-title">ประวัติรายคน</h2>
          <label class="form-label" for="person-query">ค้นหาพนักงาน</label>
          <form class="search-row" novalidate @submit.prevent="searchPeople">
            <input
              id="person-query"
              v-model="personQuery"
              class="form-control"
              type="text"
              placeholder="พิมพ์ชื่อพนักงานอย่างน้อย 2 ตัวอักษร"
              maxlength="120"
            />
            <button type="submit" class="form-btn form-btn--primary" :disabled="peopleBusy">
              {{ peopleBusy ? 'กำลังค้นหา…' : 'ค้นหา' }}
            </button>
          </form>
          <p v-if="peopleError" class="form-error" role="alert">{{ peopleError }}</p>

          <ul v-if="people.length" class="people-list">
            <li v-for="entry in people" :key="entry.id">
              <button type="button" class="person-button" :class="{ 'person-selected': person?.id === entry.id }" :aria-pressed="person?.id === entry.id" @click="choosePerson(entry)">
                <span class="person-name">{{ entry.name }}</span>
                <span class="person-sub">{{ entry.departmentName || '—' }} · {{ entry.positionName || '—' }}</span>
              </button>
            </li>
          </ul>

          <div v-if="person" class="group">
            <h3 ref="personTitle" class="group-title">ประวัติของ {{ person.name }}</h3>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr><th>วันที่</th><th>ประเภท</th><th>เวลา</th><th>สถานที่</th><th>สถานะ</th><th>กะ</th><th>เหตุผล</th></tr>
                </thead>
                <tbody>
                  <tr v-for="item in personState.items" :key="item.attendanceId">
                    <td>{{ item.date || '—' }}</td>
                    <td>{{ item.typeName || '—' }}</td>
                    <td>{{ item.time || '—' }}</td>
                    <td>{{ item.location || '—' }}</td>
                    <td>{{ item.statusLabel || '—' }}</td>
                    <td>{{ item.shift || '—' }}</td>
                    <td>{{ item.reason || '—' }}</td>
                  </tr>
                  <tr v-if="personState.items.length === 0">
                    <td colspan="7" class="table-empty"><AppLoader v-if="personState.loading" /><template v-else>ไม่พบข้อมูลตามตัวกรอง</template></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="actions">
              <button type="button" class="form-btn pager" :disabled="personState.page <= 1" @click="personState.loading || loadPerson(personState.page - 1)">ก่อนหน้า</button>
              <span class="page-note" role="status">{{ personState.loading ? 'กำลังโหลด…' : `หน้า ${personState.page}` }}</span>
              <button type="button" class="form-btn pager" :disabled="!personState.hasMore" @click="personState.loading || loadPerson(personState.page + 1)">ถัดไป</button>
              <a class="form-btn" :href="exportHref">ส่งออก Excel ของคนนี้</a>
            </div>
          </div>
        </section>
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

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 16px 24px;
  align-items: flex-start;
  justify-content: space-between;
}

.page-head > div {
  flex: 1 1 320px;
  min-width: 0;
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

.card-title {
  margin: 0 0 16px;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.filter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 16px;
}

.field {
  min-width: 0;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin-top: 16px;
}

.page-note {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.page-alert {
  margin: 0;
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

.search-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.search-row .form-control {
  flex: 1 1 220px;
  width: auto;
  min-width: 0;
}

.people-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
  gap: 8px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}

.person-button {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  min-height: 60px;
  padding: 10px 14px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: inherit;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.person-selected {
  border-color: var(--ink);
  background: var(--scene);
  box-shadow: inset 0 0 0 1px var(--ink);
}

.person-name {
  font-size: 15px;
  font-weight: 600;
}

.person-sub {
  font-size: 14px;
  color: var(--ink-muted);
}

.group {
  margin-top: 20px;
}

.group-title {
  scroll-margin: 16px;
  margin: 0 0 12px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.table-wrap {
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

.table {
  min-width: 860px;
  font-variant-numeric: tabular-nums;
}

.table .table-empty {
  padding: 24px 12px;
  color: var(--ink-muted);
  text-align: center;
}

.pager {
  min-height: 44px;
  padding: 0 18px;
  font-size: 15px;
}

@media (hover: hover) and (pointer: fine) {
  .person-button:hover {
    background: var(--scene);
  }
}

@media (max-width: 480px) {
  .filter-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px 12px;
  }

  .page-head .form-btn,
  .search-row .form-btn {
    width: 100%;
  }
}

@media (max-width: 380px) {
  .filter-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
