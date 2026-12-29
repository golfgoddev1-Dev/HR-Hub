<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, onMounted, ref } from 'vue'
import EmployeePicker from '../components/EmployeePicker.vue'
import ShiftLeadsSection from '../components/ShiftLeadsSection.vue'
import { postJson } from '../api.js'
import {
  applyApproverToggle,
  approverRows,
  approverStatusText,
  approverToggleLabel,
  approverToggleNotice,
  approverTogglePath,
} from '../lib/leave-approvers-view.js'
import { peekCached } from '../lib/data-cache.js'
import {
  APPROVALS_TTL_MS,
  dataKey,
  errorTextOf,
  invalidateApprovals,
  invalidateApproverConfig,
  loadHrDepartments,
  loaders,
  loadShared,
} from '../lib/shared-data.js'

const LOAD_ERROR = 'โหลดรายการผู้อนุมัติไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'บันทึกไม่สำเร็จ กรุณาลองใหม่'
const DEPARTMENTS_ERROR = 'โหลดรายชื่อแผนกไม่สำเร็จ กรุณาลองใหม่'

const scope = ref('department')
const rows = ref([])
const departments = ref([])
const departmentsLoading = ref(false)
const departmentsError = ref('')
const departmentFilter = ref(null)
const loading = ref(true)
const errorMessage = ref('')
const addError = ref('')
const notice = ref('')
const saving = ref(false)
const busyId = ref(null)

const approver = ref(null)
const applicant = ref(null)
const departmentId = ref(null)
const priority = ref(100)

const isEmployeeScope = computed(() => scope.value === 'employee')
const selectedDepartmentName = computed(
  () => departments.value.find((item) => item.id === departmentId.value)?.name || ''
)
const canAdd = computed(() => {
  if (saving.value) return false
  if (!approver.value) return false
  if (isEmployeeScope.value) {
    if (!applicant.value) return false
    return applicant.value.id !== approver.value.id
  }
  return Boolean(departmentId.value)
})

function employeeName(item) {
  if (!item?.fullName) return '—'
  const prefix = item.namePrefix
  return prefix && !item.fullName.startsWith(prefix) ? `${prefix} ${item.fullName}` : item.fullName
}

// Departments come from the one shared HR loader (active rows only). A failed
// read clears the list and shows a retry instead of an empty "ไม่พบแผนก" picker.
async function loadDepartments() {
  departmentsError.value = ''
  departmentsLoading.value = true
  try {
    departments.value = await loadHrDepartments()
  } catch (error) {
    departments.value = []
    departmentsError.value = errorTextOf(error, DEPARTMENTS_ERROR)
  } finally {
    departmentsLoading.value = false
  }
}

async function load(options) {
  const quiet = options?.quiet === true
  const departmentId =
    scope.value === 'department' && departmentFilter.value ? departmentFilter.value : null
  const key = dataKey.hrApprovers(scope.value, departmentId)
  if (!quiet) {
    loading.value = !peekCached(key)
    errorMessage.value = ''
  }
  try {
    await loadShared(key, loaders.hrApprovers(scope.value, departmentId), {
      // The list carries pending counts, so it is only trusted for a minute.
      ttlMs: APPROVALS_TTL_MS,
      onData: (data) => {
        rows.value = approverRows(data.results)
      },
    })
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
    if (!quiet) rows.value = []
  } finally {
    if (!quiet) loading.value = false
  }
}

async function switchScope(next) {
  scope.value = next
  notice.value = ''
  addError.value = ''
  approver.value = null
  applicant.value = null
  await load()
}

async function add() {
  if (!canAdd.value) return
  saving.value = true
  notice.value = ''
  addError.value = ''

  const body = {
    scope: scope.value,
    employeeId: approver.value.id,
    priority: Number(priority.value),
  }
  if (isEmployeeScope.value) body.applicantId = applicant.value.id
  else body.departmentId = departmentId.value

  try {
    const { status, data } = await postJson('/api/leave/hr/approvers', body)
    if (status !== 201 || data.ok !== true) {
      addError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    notice.value = 'เพิ่มผู้อนุมัติแล้ว'
    approver.value = null
    applicant.value = null
    invalidateApproverConfig()
    invalidateApprovals()
    await load()
  } catch {
    addError.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

// Switches one row either way: active rows are deactivated, inactive rows are
// switched back on. The row stays in the list in both cases.
async function toggle(item) {
  if (busyId.value) return
  busyId.value = item.id
  notice.value = ''
  errorMessage.value = ''

  try {
    const { status, data } = await postJson(
      approverTogglePath(item.id, scope.value, item.isActive),
      {}
    )
    if (status !== 200 || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    // Update the row straight away; the reload below only reconciles the rest.
    if (!applyApproverToggle(item, data)) {
      errorMessage.value = SAVE_ERROR
      return
    }
    notice.value = approverToggleNotice(item.isActive, item.pendingCount)
    invalidateApproverConfig()
    invalidateApprovals()
    await load({ quiet: true })
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    busyId.value = null
  }
}

onMounted(async () => {
  await loadDepartments()
  await load()
})
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 class="form-title">ตั้งค่าผู้อนุมัติ</h1>
          <p class="sub">
            รายบุคคลจะถูกใช้ก่อนระดับแผนก · เลข priority น้อยกว่าถูกเลือกก่อน ·
            สลับเปิด/ปิดใช้งานได้ (ไม่ลบแถว) เพื่อไม่ให้ใบลาค้างอ้างถึงแถวที่หายไป
          </p>
        </div>
      </div>

      <div class="tabs" role="group" aria-label="ขอบเขตผู้อนุมัติ">
        <button
          type="button"
          class="tab"
          :class="{ 'tab-active': scope === 'department' }"
          :aria-pressed="scope === 'department'"
          @click="switchScope('department')"
        >
          ระดับแผนก
        </button>
        <button
          type="button"
          class="tab"
          :class="{ 'tab-active': scope === 'employee' }"
          :aria-pressed="scope === 'employee'"
          @click="switchScope('employee')"
        >
          รายบุคคล
        </button>
      </div>

      <section class="card">
        <h2 class="card-title">เพิ่มผู้อนุมัติ</h2>

        <div v-if="!isEmployeeScope" class="field">
          <label class="form-label" for="approver-department">แผนก</label>
          <p v-if="departmentsError" class="form-error departments-error" role="alert">
            {{ departmentsError }}
            <button type="button" class="form-btn" @click="loadDepartments">ลองใหม่</button>
          </p>
          <v-select
            v-else
            id="approver-department"
            v-model="departmentId"
            :menu-props="{ contentClass: 'paper-menu' }"
            :items="departments"
            item-title="name"
            item-value="id"
            variant="outlined"
            density="comfortable"
            hide-details
            placeholder="เลือกแผนก"
            :no-data-text="departmentsLoading ? 'กำลังโหลด…' : 'ไม่พบแผนก'"
          />
        </div>

        <EmployeePicker v-if="isEmployeeScope" v-model="applicant" label="พนักงานที่ต้องการตั้งผู้อนุมัติ" />
        <EmployeePicker v-model="approver" label="ผู้อนุมัติ" active-only />

        <div class="field">
          <label class="form-label" for="approver-priority">ลำดับความสำคัญ (1–999, น้อยก่อน)</label>
          <input id="approver-priority" v-model.number="priority" class="form-control" type="number" min="1" max="999" />
        </div>

        <p v-if="isEmployeeScope && applicant && approver && applicant.id === approver.id" class="form-error same-person" role="alert">
          ผู้อนุมัติต้องไม่ใช่พนักงานคนเดียวกัน
        </p>

        <p v-if="addError" class="form-alert" role="alert">{{ addError }}</p>
        <button type="button" class="form-btn form-btn--primary add-btn" :disabled="!canAdd" @click="add">
          {{ saving ? 'กำลังบันทึก…' : 'เพิ่มผู้อนุมัติ' }}
        </button>
      </section>

      <!-- Per-department setup: who hears about every decision in this
           department. The section owns its own read and save. -->
      <ShiftLeadsSection
        v-if="!isEmployeeScope && departmentId"
        :key="departmentId"
        :department-id="departmentId"
        :department-name="selectedDepartmentName"
      />
      <p v-else-if="!isEmployeeScope" class="hint">
        เลือกแผนกเพื่อตั้งหัวหน้ากะที่รับแจ้งทราบ
      </p>

      <section class="card">
        <div class="card-head">
          <h2 class="card-title">รายการผู้อนุมัติ</h2>
          <div v-if="!isEmployeeScope" class="filter">
            <v-select
              v-model="departmentFilter"
              aria-label="กรองตามแผนก"
              :menu-props="{ contentClass: 'paper-menu' }"
              :items="departments"
              item-title="name"
              item-value="id"
              variant="outlined"
              density="compact"
              hide-details
              clearable
              placeholder="ทุกแผนก"
              @update:model-value="load"
            />
          </div>
        </div>

        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>

        <AppLoader v-if="loading" label="กำลังโหลด…" />
        <p v-else-if="rows.length === 0" class="form-hint">ยังไม่มีรายการในขอบเขตนี้</p>

        <div v-else class="list">
          <div v-for="item in rows" :key="item.id" class="row" :class="{ 'row-off': !item.isActive }">
            <div class="row-main">
              <span class="row-name-line">
                <span class="row-name">
                  <template v-if="isEmployeeScope">
                    {{ item.employeeName || '—' }} → {{ item.approverName || '—' }}
                  </template>
                  <template v-else>
                    {{ item.departmentName || '—' }} → {{ item.employeeName || '—' }}
                  </template>
                </span>
                <span class="status-chip" :class="item.isActive ? 'chip-on' : 'chip-off'">
                  {{ approverStatusText(item.isActive) }}
                </span>
              </span>
              <span class="row-meta"> priority {{ item.priority }} · ใบลาค้าง {{ item.pendingCount }} ใบ </span>
            </div>
            <button
              type="button"
              class="form-btn toggle-btn"
              :class="{ 'form-btn--danger': item.isActive }"
              :disabled="busyId === item.id"
              @click="toggle(item)"
            >
              <svg
                v-if="item.isActive"
                class="btn-icon"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  fill="currentColor"
                  d="M17 7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h10c2.76 0 5-2.24 5-5s-2.24-5-5-5zM7 15c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"
                />
              </svg>
              <svg
                v-else
                class="btn-icon"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  fill="currentColor"
                  d="M17 7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h10c2.76 0 5-2.24 5-5s-2.24-5-5-5zm0 8c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"
                />
              </svg>
              <span class="btn-label">
                {{ busyId === item.id ? 'กำลังบันทึก…' : approverToggleLabel(item.isActive) }}
              </span>
            </button>
          </div>
        </div>
      </section>
    </main>
</template>

<style scoped>
.content {
  max-width: 900px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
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

.tabs {
  display: flex;
  gap: 4px;
  width: fit-content;
  margin-bottom: 16px;
  padding: 4px !important;
  border-radius: 999px;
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

/* A Vuetify field's inner input is a focus proxy: the 44px hit area belongs to
   the wrapper (docs/ai/hr-hub-ui-motion.md section 4). */
:deep(.v-field) {
  min-height: 44px;
}

.field {
  margin-bottom: 20px;
}

.same-person {
  margin: 0 0 16px;
}

.departments-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.card-head .card-title {
  margin: 0;
}

.filter {
  flex: 0 1 260px;
  min-width: 200px;
}

.notice {
  margin: 0 0 16px;
  padding: 12px 16px;
  border: 1px solid #1c6b3f;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  line-height: 1.6;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 0;
}

.row + .row {
  border-top: 1px solid var(--line);
}

.row-main {
  display: grid;
  flex: 1 1 220px;
  gap: 4px;
  min-width: 0;
}

.row-name-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.row-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}

/* A switched-off approver stays readable: muted, never faded. */
.row-off .row-name {
  color: var(--ink-muted);
}

.row-meta {
  font-size: 14px;
  color: var(--ink-muted);
}

.status-chip {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.chip-on { background: #e6f4ec; color: #1c6b3f; }
.chip-off { background: #f1f1f1; color: #5f5f5f; }

.btn-icon {
  flex: none;
}

@media (max-width: 520px) {
  .tabs {
    width: 100%;
  }

  .tab {
    flex: 1;
    padding: 0 12px;
  }

  .filter {
    flex-basis: 100%;
  }

  .row-main {
    flex-basis: 100%;
  }

  .toggle-btn,
  .add-btn {
    width: 100%;
  }
}

@media (hover: hover) and (pointer: fine) {
  .tab:not(.tab-active):hover {
    background: var(--scene);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .tab,
  .status-chip {
    transition: background-color var(--motion-release) ease, color var(--motion-release) ease;
  }
}
</style>
