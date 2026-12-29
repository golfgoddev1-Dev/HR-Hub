<script setup>
import AppLoader from '../components/AppLoader.vue'
// HR certificate access. Pick an employee, then open that employee's sick-leave
// certificates. The list endpoint returns ids, codes, dates and status only; the
// file itself is streamed by the Worker through the HR-only route, never a URL.
import { ref } from 'vue'
import EmployeePicker from '../components/EmployeePicker.vue'
import { formatThaiDateRange } from '../lib/thai-date.js'

const LOAD_ERROR = 'โหลดรายการใบรับรองแพทย์ไม่สำเร็จ กรุณาลองใหม่'
const EMPTY = 'ไม่พบใบรับรองแพทย์ของพนักงานคนนี้'
const STATUS_LABELS = {
  pending: 'รออนุมัติ',
  approved: 'อนุมัติแล้ว',
  rejected: 'ไม่อนุมัติ',
  cancelled: 'ยกเลิก',
}

const employee = ref(null)
const loading = ref(false)
const errorMessage = ref('')
const results = ref([])

function statusLabel(value) {
  return STATUS_LABELS[value] ?? value ?? '—'
}

// Same-origin, cookie-authenticated: the Worker checks HR again and streams the
// file. A new tab keeps this list in place.
function certificateUrl(id) {
  return `/api/hr/leave-requests/${encodeURIComponent(id)}/medical-certificate`
}

async function load() {
  results.value = []
  errorMessage.value = ''
  if (!employee.value?.id) return

  loading.value = true
  try {
    const response = await fetch(
      `/api/hr/employees/${encodeURIComponent(employee.value.id)}/medical-certificates`,
      { credentials: 'same-origin', cache: 'no-store' }
    )
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    results.value = Array.isArray(data.results) ? data.results : []
  } catch {
    errorMessage.value = LOAD_ERROR
  } finally {
    loading.value = false
  }
}

function selectEmployee(value) {
  employee.value = value
  if (value?.id) load()
  else results.value = []
}
</script>

<template>
  <main class="content paper-page">
    <div class="head">
      <h1 class="form-title">ใบรับรองแพทย์</h1>
      <p class="sub">
        เลือกพนักงานเพื่อดูใบรับรองแพทย์ของการลาป่วย · ไฟล์เปิดในแท็บใหม่และถูกส่งผ่านระบบ
        โดยตรวจสิทธิ์ทุกครั้ง
      </p>
    </div>

    <section class="card">
      <EmployeePicker
        :model-value="employee"
        label="พนักงาน"
        placeholder="พิมพ์ชื่อหรือรหัสพนักงาน"
        @update:model-value="selectEmployee"
      />
    </section>

    <section v-if="employee" class="card">
      <h2 class="card-title">รายการที่พบ</h2>

      <AppLoader v-if="loading" label="กำลังโหลด…" />
      <p v-else-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>
      <p v-else-if="results.length === 0" class="form-hint">{{ EMPTY }}</p>

      <ul v-else class="list">
        <li v-for="item in results" :key="item.id" class="row">
          <div class="row-main">
            <span class="row-code">{{ item.requestCode || '—' }}</span>
            <span class="row-dates">
              {{ formatThaiDateRange(item.startDate, item.endDate) }}
            </span>
            <span class="status-chip" :class="item.status">{{ statusLabel(item.status) }}</span>
          </div>
          <a
            class="form-btn open-btn"
            :href="certificateUrl(item.id)"
            target="_blank"
            rel="noopener noreferrer"
          >
            เปิดใบรับรองแพทย์
          </a>
        </li>
      </ul>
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

.card > .picker:last-child {
  margin-bottom: 0;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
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
  display: flex;
  flex: 1 1 220px;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
  min-width: 0;
}

.row-code {
  font: 600 14px/1.5 'IBM Plex Sans Thai', sans-serif;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.row-dates {
  font-size: 15px;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.status-chip {
  padding: 3px 10px;
  border-radius: 999px;
  background: #f1f1f1;
  color: #5f5f5f;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.status-chip.pending { background: #fff2df; color: #8a4b06; }
.status-chip.approved { background: #e6f4ec; color: #1c6b3f; }
.status-chip.rejected { background: #fdecec; color: #a01b1b; }

@media (max-width: 480px) {
  .row-main {
    flex-basis: 100%;
  }

  .open-btn {
    width: 100%;
  }
}
</style>
