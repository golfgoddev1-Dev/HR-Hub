<script setup>
import AppLoader from '../components/AppLoader.vue'
// Read-only contacts for the signed-in employee's own leave route. The Worker
// takes the employee id from the session; this page never sends one.
import { onMounted, ref } from 'vue'
import { DATA_KEYS, PAGE_TTL_MS, errorTextOf, loaders, loadShared } from '../lib/shared-data.js'

const LOAD_ERROR = 'โหลดข้อมูลผู้อนุมัติไม่สำเร็จ กรุณาลองใหม่'
const NOTE = 'ข้อมูลนี้ให้ไว้เพื่อการติดต่อเท่านั้น หากต้องการแก้ไขข้อมูลกรุณาติดต่อฝ่ายบุคคล (HR)'
const NO_PHONE = 'ยังไม่มีข้อมูล'

const loading = ref(true)
const loadError = ref('')
const approvers = ref([])
const shiftLeads = ref([])

function personName(person) {
  return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || '—'
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    await loadShared(DATA_KEYS.myApprovers, loaders.myApprovers, {
      ttlMs: PAGE_TTL_MS,
      onData: (data) => {
        approvers.value = Array.isArray(data.approvers) ? data.approvers : []
        shiftLeads.value = Array.isArray(data.shiftLeads) ? data.shiftLeads : []
      },
    })
  } catch (error) {
    loadError.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="content paper-page">
    <div class="head">
      <div>
        <h1 class="form-title">ผู้อนุมัติของฉัน</h1>
        <p class="sub">ผู้ที่อนุมัติใบลาของคุณ และหัวหน้ากะของแผนกคุณ</p>
      </div>
    </div>

    <section class="readonly-note" role="note">
      <span class="readonly-badge">อ่านอย่างเดียว</span>
      <p>{{ NOTE }}</p>
    </section>

    <AppLoader v-if="loading" label="กำลังโหลด…" />
    <v-alert v-else-if="loadError" type="error" variant="tonal">{{ loadError }}</v-alert>

    <template v-else>
      <section class="block">
        <h2 class="section-title">ผู้อนุมัติใบลาของฉัน</h2>
        <p v-if="approvers.length === 0" class="empty">ยังไม่มีข้อมูลผู้อนุมัติใบลา</p>
        <div v-else class="people">
          <article v-for="(person, index) in approvers" :key="`approver-${index}`" class="person-card">
            <h3 class="person-name">{{ personName(person) }}</h3>
            <dl class="rows">
              <div class="row">
                <dt>แผนก</dt>
                <dd>{{ person.departmentName || '—' }}</dd>
              </div>
              <div class="row">
                <dt>ตำแหน่ง</dt>
                <dd>{{ person.positionName || '—' }}</dd>
              </div>
              <div class="row">
                <dt>โทรศัพท์</dt>
                <dd :class="{ muted: !person.phone }">{{ person.phone || NO_PHONE }}</dd>
              </div>
            </dl>
          </article>
        </div>
      </section>

      <section class="block">
        <h2 class="section-title">หัวหน้ากะของฉัน</h2>
        <p v-if="shiftLeads.length === 0" class="empty">ยังไม่มีข้อมูลหัวหน้ากะ</p>
        <div v-else class="people">
          <article v-for="(person, index) in shiftLeads" :key="`shift-${index}`" class="person-card">
            <h3 class="person-name">{{ personName(person) }}</h3>
            <dl class="rows">
              <div class="row">
                <dt>แผนก</dt>
                <dd>{{ person.departmentName || '—' }}</dd>
              </div>
              <div class="row">
                <dt>ตำแหน่ง</dt>
                <dd>{{ person.positionName || '—' }}</dd>
              </div>
              <div class="row">
                <dt>โทรศัพท์</dt>
                <dd :class="{ muted: !person.phone }">{{ person.phone || NO_PHONE }}</dd>
              </div>
            </dl>
          </article>
        </div>
      </section>
    </template>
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

.empty {
  margin: 0;
  font-size: 15px;
  color: var(--ink-body);
}

.block {
  margin-bottom: 20px;
  padding: 24px;
  border-radius: 20px;
}

.section-title {
  margin: 0 0 16px;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
}

.app-layout-inner .block > .section-title {
  padding: 0;
}

.people {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
}

.person-card {
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.person-name {
  margin: 0 0 12px;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.4;
}

.rows {
  display: grid;
  gap: 8px;
  margin: 0;
}

.row {
  display: flex;
  gap: 12px;
  align-items: baseline;
  justify-content: space-between;
  min-width: 0;
}

.row dt {
  flex: 0 0 auto;
  font-size: 14px;
  color: var(--ink-muted);
}

.row dd {
  margin: 0;
  min-width: 0;
  text-align: right;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.row dd.muted {
  font-weight: 500;
  color: var(--ink-muted);
}

@media (max-width: 520px) {
  .block,
  .readonly-note {
    padding: 16px;
  }
}
</style>
