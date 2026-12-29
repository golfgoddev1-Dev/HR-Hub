<script setup>
import AppLoader from '../components/AppLoader.vue'
import { onMounted, ref } from 'vue'
import { getSession } from '../api.js'
import { formatEmail, readProfile } from '../lib/profile-form.js'
import { DATA_KEYS, PAGE_TTL_MS, errorTextOf, loaders, loadShared } from '../lib/shared-data.js'
import PushToggle from '../components/PushToggle.vue'
import HrMenuShortcutSettings from '../components/HrMenuShortcutSettings.vue'

const LOAD_ERROR = 'โหลดข้อมูลส่วนตัวไม่สำเร็จ กรุณาลองใหม่'

const loading = ref(true)
const loadError = ref('')
const isApprover = ref(false)
const isHr = ref(false)
const profile = ref(readProfile({}))

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    await loadShared(DATA_KEYS.profile, loaders.profile, {
      ttlMs: PAGE_TTL_MS,
      onData: (data) => {
        profile.value = readProfile(data)
      },
    })
  } catch (error) {
    loadError.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

async function loadApprover() {
  const session = await getSession()
  isApprover.value = session?.isApprover === true
  // Only HR has an HR home to arrange, so only HR sees the menu picker.
  isHr.value = session?.role === 'hr'
}

onMounted(() => {
  load()
  loadApprover()
})
</script>

<template>
  <main class="content paper-page">
    <div class="head">
      <div>
        <h1 class="form-title">ข้อมูลส่วนตัว</h1>
        <p class="sub">ข้อมูลส่วนตัวของคุณเป็นแบบอ่านอย่างเดียว</p>
      </div>
    </div>

    <section class="readonly-note" role="note" aria-label="ข้อมูลส่วนตัวอ่านอย่างเดียว">
      <span class="readonly-badge">อ่านอย่างเดียว</span>
      <p>หากต้องการแก้ไขข้อมูล กรุณาติดต่อฝ่ายบุคคล (HR) เท่านั้น</p>
    </section>

    <AppLoader v-if="loading" label="กำลังโหลด…" />
    <v-alert v-else-if="loadError" type="error" variant="tonal">{{ loadError }}</v-alert>

    <PushToggle v-if="!loading && !loadError" :approver="isApprover" />

    <HrMenuShortcutSettings
      v-if="!loading && !loadError && isHr"
      :saved="profile.hrMenuShortcuts"
    />

    <section v-if="!loading && !loadError" class="card" aria-readonly="true">
      <dl class="rows">
        <div class="row">
          <dt>รหัสพนักงาน</dt>
          <dd>{{ profile.employeeCode || '—' }}</dd>
        </div>
        <div class="row">
          <dt>คำนำหน้า</dt>
          <dd>{{ profile.namePrefix || '—' }}</dd>
        </div>
        <div class="row">
          <dt>ชื่อ-นามสกุล</dt>
          <dd>{{ profile.fullName || '—' }}</dd>
        </div>
        <div class="row">
          <dt>อีเมล</dt>
          <dd :class="{ muted: !profile.email }">{{ formatEmail(profile) }}</dd>
        </div>
        <div class="row">
          <dt>เบอร์มือถือ</dt>
          <dd>{{ profile.phone || '—' }}</dd>
        </div>
        <div class="row">
          <dt>แผนก</dt>
          <dd>
            {{ profile.departmentName || '—' }}
            <span v-if="profile.departmentActive === false" class="flag">ปิดใช้งาน</span>
          </dd>
        </div>
        <div v-if="profile.positionName" class="row">
          <dt>ตำแหน่ง</dt>
          <dd>{{ profile.positionName }}</dd>
        </div>
      </dl>
    </section>
  </main>
</template>

<style scoped>
.content {
  max-width: 960px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 20px;
}

.sub {
  margin: 4px 0 0;
  max-width: 60ch;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.readonly-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 0 0 20px;
  padding: 16px 24px;
  border: 1px solid var(--ink);
  border-radius: 20px;
  background: var(--paper-glass-strong);
}

.readonly-note p {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.6;
}

.readonly-badge {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.card {
  margin-top: 20px;
  padding: 24px;
  border-radius: 20px;
}

.rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px 24px;
  margin: 0;
}

.row {
  min-width: 0;
}

.row dt {
  font-size: 14px;
  color: var(--ink-muted);
}

.row dd {
  margin: 4px 0 0;
  font-size: 16px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.row dd.muted {
  font-weight: 500;
  color: var(--ink-muted);
}

.flag {
  display: inline-block;
  margin-left: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fdecec;
  color: var(--danger);
  font-size: 13px;
  font-weight: 700;
}

@media (min-width: 620px) {
  .rows {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 520px) {
  .card,
  .readonly-note {
    padding: 16px;
  }
}
</style>
