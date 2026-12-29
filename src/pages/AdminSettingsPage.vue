<script setup>
// System-admin only: every organisation-wide setting the system runs on, read-only.
// HR edits the leave values and holidays on its own pages; the sign-in rules
// are fixed in the Worker. Wording and parsing live in src/lib/admin-settings.js.
import AppLoader from '../components/AppLoader.vue'
import { nextTick, onMounted, ref } from 'vue'
import {
  SECURITY_ROWS,
  SETTINGS_LOAD_ERROR,
  SETTINGS_URL,
  daysText,
  readSettings,
} from '../lib/admin-settings.js'
import { formatBangkokDate, formatBangkokTime } from '../time.js'

const settings = ref(null)
const loading = ref(true)
const errorMessage = ref('')

const retryButton = ref(null)
const firstGroup = ref(null)

async function load() {
  loading.value = true
  errorMessage.value = ''
  try {
    const response = await fetch(SETTINGS_URL, { credentials: 'same-origin' })
    const data = await response.json().catch(() => null)
    const parsed = response.ok ? readSettings(data) : null
    if (!parsed) {
      settings.value = null
      errorMessage.value = typeof data?.message === 'string' ? data.message : SETTINGS_LOAD_ERROR
      return
    }
    settings.value = parsed
  } catch {
    settings.value = null
    errorMessage.value = SETTINGS_LOAD_ERROR
  } finally {
    loading.value = false
  }
}

function changedText(leave) {
  if (!leave.configured || !leave.updatedAt) return 'ฝ่ายบุคคลยังไม่เคยแก้ ระบบใช้ค่าเริ่มต้น'
  const when = `${formatBangkokDate(leave.updatedAt)} เวลา ${formatBangkokTime(leave.updatedAt)}`
  if (!leave.updatedBy) return `แก้ล่าสุด ${when}`
  return `แก้ล่าสุด ${when} โดย ${leave.updatedBy.fullName} (${leave.updatedBy.employeeCode})`
}

// The retry button is replaced while it loads; focus goes back to it, or to the first group.
async function retry() {
  await load()
  await nextTick()
  ;(retryButton.value ?? firstGroup.value)?.focus()
}

onMounted(load)
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">ตั้งค่าระบบ</h1>
      <p class="sub">
        ค่าที่ระบบใช้อยู่ตอนนี้ หน้านี้ดูได้อย่างเดียว การเก็บข้อมูลการลาและวันหยุดแก้ได้ที่เมนูของฝ่ายบุคคล
      </p>
    </header>

    <div v-if="loading && !settings" class="card"><AppLoader label="กำลังโหลดค่าตั้งค่า…" /></div>
    <div v-else-if="errorMessage" class="card failed" role="alert">
      <p class="form-error">{{ errorMessage }}</p>
      <button ref="retryButton" type="button" class="form-btn" :disabled="loading" @click="retry">โหลดอีกครั้ง</button>
    </div>

    <template v-if="settings">
      <section ref="firstGroup" class="card" tabindex="-1" aria-labelledby="group-leave">
        <h2 id="group-leave" class="card-title">การเก็บข้อมูลการลา</h2>

        <div class="purge" :class="{ 'purge-on': settings.leave.leaveRetentionEnabled }">
          <p class="purge-label">ลบใบลาเก่าอัตโนมัติ</p>
          <p class="purge-value">
            <template v-if="settings.leave.leaveRetentionEnabled">
              เปิดอยู่ ลบใบลาที่เก่ากว่า {{ daysText(settings.leave.leaveRetentionDays) }}
            </template>
            <template v-else>ปิดอยู่ ระบบเก็บใบลาไว้ทั้งหมด</template>
          </p>
        </div>

        <dl class="rows">
          <div class="row">
            <dt class="row-label">เก็บไฟล์ใบรับรองแพทย์</dt>
            <dd class="row-value">{{ daysText(settings.leave.certificateRetentionDays) }}</dd>
          </div>
        </dl>

        <p class="text note">{{ changedText(settings.leave) }}</p>
      </section>

      <section class="card" aria-labelledby="group-holidays">
        <h2 id="group-holidays" class="card-title">วันหยุดบริษัท</h2>
        <dl class="rows">
          <div class="row">
            <dt class="row-label">วันหยุดในปีนี้</dt>
            <dd class="row-value">{{ settings.holidays.count }} วัน</dd>
          </div>
          <div class="row">
            <dt class="row-label">วันหยุดถัดไป</dt>
            <dd class="row-value">
              <template v-if="settings.holidays.next">
                {{ formatBangkokDate(settings.holidays.next.date) }}
                <span class="row-detail">{{ settings.holidays.next.name }}</span>
              </template>
              <template v-else>ยังไม่มีวันหยุดที่จะถึง</template>
            </dd>
          </div>
        </dl>
        <p v-if="settings.holidays.count === 0" class="text note">
          ยังไม่มีวันหยุดของปีนี้ ฝ่ายบุคคลเพิ่มได้ที่หน้าวันหยุดบริษัท
        </p>
      </section>

      <section class="card" aria-labelledby="group-security">
        <h2 id="group-security" class="card-title">การเข้าสู่ระบบ</h2>
        <dl class="rows">
          <div v-for="row in SECURITY_ROWS" :key="row.key" class="row">
            <dt class="row-label">{{ row.label }}</dt>
            <dd class="row-value">{{ settings.security[row.key] }} {{ row.unit }}</dd>
          </div>
        </dl>
        <p class="text note">ค่าในส่วนนี้เปลี่ยนได้เมื่อแก้โค้ดของระบบเท่านั้น</p>
      </section>
    </template>
  </main>
</template>

<style scoped>
.content {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 960px;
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


.card {
  min-width: 0;
  padding: 24px;
  border-radius: 20px;
}

.card-title {
  margin: 0;
  font: 600 20px/1.35 'Prompt', sans-serif;
  color: var(--ink);
}

.text {
  margin: 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.card-title {
  margin-bottom: 12px;
}

.failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.failed .form-error {
  margin: 0;
}

/* The one bold element: the only setting here that deletes data. */
.purge {
  margin: 0 0 8px;
  padding: 16px 20px;
  border-radius: 14px;
  background: var(--paper-raised);
}

.purge-on {
  background: var(--ink);
  color: var(--on-ink);
}

.purge-label {
  margin: 0 0 4px;
  font-size: 15px;
}

.purge-value {
  margin: 0;
  font: 600 22px/1.4 'Prompt', sans-serif;
  overflow-wrap: anywhere;
}

.rows {
  margin: 0;
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  padding: 12px 0;
  font-size: 16px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.row + .row {
  border-top: 1px solid var(--line);
}

.row-label {
  color: var(--ink-body);
}

.row-value {
  margin: 0;
  font-weight: 600;
  color: var(--ink);
}

.row-detail {
  display: block;
  font-weight: 400;
  color: var(--ink-body);
}

.note {
  margin-top: 12px;
  font-size: 15px;
  color: var(--ink-muted);
}

@media (max-width: 480px) {
  .card {
    padding: 18px;
  }

  .row {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
}
</style>
