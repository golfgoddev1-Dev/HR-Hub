<script setup>
// System-admin only: are Supabase's Postgres, Auth, Realtime and API gateway
// answering, and how fast? Read-only; one request on open, one every
// REFRESH_SECONDS while the page is visible and in use, and one each time
// "ตรวจอีกครั้ง" is pressed. Wording and
// rules live in src/lib/admin-supabase-status.js.
import AppLoader from '../components/AppLoader.vue'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  REFRESH_SECONDS,
  SERVICES,
  STATES,
  SUPABASE_STATUS_ERROR,
  SUPABASE_STATUS_URL,
  readStatus,
  startAutoRefresh,
} from '../lib/admin-supabase-status.js'
import { formatBangkokTime } from '../time.js'

const status = ref(null)
const loading = ref(true)
const errorMessage = ref('')
let stopRefresh = () => {}

async function check() {
  loading.value = true
  errorMessage.value = ''
  try {
    const response = await fetch(SUPABASE_STATUS_URL, { credentials: 'same-origin' })
    const data = await response.json().catch(() => null)
    const parsed = response.ok ? readStatus(data) : null
    if (!parsed) {
      status.value = null
      errorMessage.value = typeof data?.message === 'string' ? data.message : SUPABASE_STATUS_ERROR
      return
    }
    status.value = parsed
  } catch {
    status.value = null
    errorMessage.value = SUPABASE_STATUS_ERROR
  } finally {
    loading.value = false
  }
}

// Tallest bucket fills the bar; a non-empty bucket is never thinner than 1 unit.
function barHeight(all, n) {
  const max = Math.max(...all, 1)
  return n === 0 ? 0 : Math.max((n / max) * 16, 1)
}

// The button is disabled while it works, which drops its focus; hand it back after.
async function refocus(button, run) {
  await run()
  button?.focus()
}

onMounted(() => {
  stopRefresh = startAutoRefresh(check)
})
onBeforeUnmount(() => stopRefresh())
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">สถานะ Supabase</h1>
      <p class="sub">
        ดูว่า Postgres, Auth, Realtime และ API Gateway ตอบสนองหรือไม่ และใช้เวลาเท่าไร
        ระบบตรวจซ้ำอัตโนมัติทุก {{ REFRESH_SECONDS }} วินาทีขณะเปิดหน้านี้และมีการใช้งาน
      </p>
      <p v-if="status" class="checked">ตรวจเมื่อ {{ formatBangkokTime(status.checkedAt) }}</p>
    </header>

    <div v-if="loading && !status" class="card"><AppLoader label="กำลังตรวจสถานะ…" /></div>
    <p v-else-if="errorMessage" class="form-alert page-alert" role="alert">{{ errorMessage }}</p>

    <section v-if="status" class="card services" aria-label="สถานะแต่ละบริการ">
      <ul class="list">
        <li
          v-for="meta in SERVICES"
          :key="meta.key"
          class="row"
          :class="`state-${status.services[meta.key].state}`"
        >
          <div class="name">
            <h2 class="card-title">{{ meta.title }}</h2>
            <p class="text">{{ meta.note }}</p>
          </div>
          <div v-if="meta.usage && status.usage.state === 'ok'" class="usage">
            <svg class="bars" viewBox="0 0 60 16" preserveAspectRatio="none" aria-hidden="true">
              <rect
                v-for="(n, i) in status.usage.bars[meta.usage]"
                :key="i"
                :x="(i * 60) / status.usage.bars[meta.usage].length"
                :width="Math.max(60 / status.usage.bars[meta.usage].length - 0.6, 0.4)"
                :y="16 - barHeight(status.usage.bars[meta.usage], n)"
                :height="barHeight(status.usage.bars[meta.usage], n)"
              />
            </svg>
            <p class="usage-n">{{ status.usage.totals[meta.usage].toLocaleString('th-TH') }} ครั้งใน 1 ชั่วโมง</p>
          </div>
          <p class="ms">{{ status.services[meta.key].ms }}<span class="unit"> ms</span></p>
          <p class="status" role="status">
            <span class="material-symbols-outlined status-icon" aria-hidden="true">
              {{ STATES[status.services[meta.key].state].icon }}
            </span>
            {{ STATES[status.services[meta.key].state].label }}
          </p>
        </li>
      </ul>
    </section>

    <p v-if="status?.usage.state === 'error'" class="card text" role="status">
      ดึงจำนวนการเรียกไม่ได้ (รหัส {{ status.usage.status }}) ตรวจโทเค็น SUPABASE_MANAGEMENT_TOKEN ของ worker
    </p>

    <div class="actions">
      <button type="button" class="form-btn form-btn--primary" :disabled="loading" @click="refocus($event.currentTarget, check)">
        {{ loading ? 'กำลังตรวจ…' : 'ตรวจอีกครั้ง' }}
      </button>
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


.checked {
  margin: 6px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.page-alert {
  margin: 0;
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

.services {
  padding-block: 8px;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 128px 116px 160px;
  align-items: center;
  gap: 16px;
  padding: 18px 0;
}

.row + .row {
  border-top: 1px solid var(--line);
}

.name { grid-column: 1; }
.ms { grid-column: 3; }

.status {
  grid-column: 4;
  justify-self: end;
}

.usage {
  display: grid;
  grid-column: 2;
  justify-items: end;
  gap: 4px;
}

.bars {
  width: 120px;
  height: 24px;
  fill: var(--ink);
}

.usage-n {
  margin: 0;
  font-size: 14px;
  color: var(--ink-muted);
}

.ms {
  margin: 0;
  font: 600 28px/1.15 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
  color: var(--ink);
}

.unit {
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-muted);
}

/* The one bold element: the state, in its own semantic fill. */
.status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 6px 14px;
  border-radius: 999px;
  font: 600 15px/1.4 'Prompt', sans-serif;
}

.status-icon {
  font-size: 20px;
}

.state-ok .status { background: #e6f4ec; color: #1c6b3f; }
.state-slow .status { background: #fff2df; color: #8a4b06; }
.state-down .status { background: #fdecec; color: #a01b1b; }

@media (max-width: 767px) {
  .row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .name,
  .usage {
    grid-column: 1 / -1;
  }

  .usage {
    justify-items: start;
  }

  .ms {
    grid-column: 1;
    text-align: left;
  }

  .status {
    grid-column: 2;
  }
}

@media (max-width: 480px) {
  .card {
    padding: 18px;
  }

  .services {
    padding-block: 4px;
  }

  .actions .form-btn {
    width: 100%;
  }
}
</style>
