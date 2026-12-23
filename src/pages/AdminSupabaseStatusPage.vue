<script setup>
// System-admin only: are Supabase's Postgres, Auth, Realtime and API gateway
// answering, and how fast? Read-only; one request on open, one every
// REFRESH_SECONDS while the page is visible and in use, and one each time
// "ตรวจอีกครั้ง" is pressed. Wording and
// rules live in src/lib/admin-supabase-status.js.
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

onMounted(() => {
  stopRefresh = startAutoRefresh(check)
})
onBeforeUnmount(() => stopRefresh())
</script>

<template>
  <main class="content sb">
    <header class="head">
      <h1 class="title">สถานะ Supabase</h1>
      <p class="sub">
        ดูว่า Postgres, Auth, Realtime และ API Gateway ตอบสนองหรือไม่ และใช้เวลาเท่าไร
        ระบบตรวจซ้ำอัตโนมัติทุก {{ REFRESH_SECONDS }} วินาทีขณะเปิดหน้านี้และมีการใช้งาน
      </p>
      <p v-if="status" class="checked">ตรวจเมื่อ {{ formatBangkokTime(status.checkedAt) }}</p>
    </header>

    <p v-if="loading && !status" class="hint" role="status">กำลังตรวจสถานะ…</p>
    <p v-else-if="errorMessage" class="hint hint-error" role="alert">{{ errorMessage }}</p>

    <section v-if="status" class="card services" aria-label="สถานะแต่ละบริการ">
      <ul class="list">
        <li
          v-for="meta in SERVICES"
          :key="meta.key"
          class="row"
          :class="`state-${status.services[meta.key].state}`"
        >
          <div class="name">
            <h2 class="service">{{ meta.title }}</h2>
            <p class="note">{{ meta.note }}</p>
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

    <p v-if="status?.usage.state === 'error'" class="hint" role="status">
      ดึงจำนวนการเรียกไม่ได้ (รหัส {{ status.usage.status }}) ตรวจโทเค็น SUPABASE_MANAGEMENT_TOKEN ของ worker
    </p>

    <div class="actions">
      <button type="button" class="recheck" :disabled="loading" @click="check">
        {{ loading ? 'กำลังตรวจ…' : 'ตรวจอีกครั้ง' }}
      </button>
    </div>
  </main>
</template>

<style scoped>
.sb {
  --ink: #1e1b4b;
  --ink-body: #334155;
  --ink-muted: #475569;
  --accent: #4f46e5;
  --accent-strong: #4338ca;
  --accent-ink: #ffffff;
  --focus: #8b5cf6;
  --line: rgba(30, 27, 75, 0.16);
  --ok-fill: #e6f4ec;
  --ok-ink: #1c6b3f;
  --slow-fill: #fff2df;
  --slow-ink: #8a4b06;
  --down-fill: #fdecec;
  --down-ink: #a01b1b;
  --tap-target: 44px;

  max-width: 880px;
  margin: 0 auto;
  padding: 24px 0 64px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-family: 'Sarabun', sans-serif;
  color: var(--ink-body);
}

.sb,
.sb * {
  box-sizing: border-box;
}

.material-symbols-outlined {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  direction: ltr;
  -webkit-font-smoothing: antialiased;
  font-feature-settings: 'liga';
}

.title {
  margin: 0 0 8px;
  font-family: 'Prompt', sans-serif;
  font-size: 28px;
  font-weight: 600;
  line-height: 1.15;
  color: var(--ink);
}

.sub,
.checked {
  margin: 0;
  max-width: 68ch;
  font-size: 16px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.checked {
  margin-top: 8px;
}

.hint {
  margin: 0;
  font-size: 16px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.hint-error {
  color: var(--down-ink);
}

.services {
  padding: 8px 24px;
  border-radius: 20px;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 16px;
  padding: 16px 0;
}

.row + .row {
  border-top: 1px solid var(--line);
}

.service {
  margin: 0 0 4px;
  font-family: 'Prompt', sans-serif;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink);
}

.note {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.usage {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.bars {
  width: 120px;
  height: 24px;
  fill: var(--accent);
}

.usage-n {
  margin: 0;
  font-size: 15px;
  color: var(--ink-muted);
}

.ms {
  min-width: 6ch;
  margin: 0;
  font-family: 'IBM Plex Sans Thai', 'IBM Plex Sans', sans-serif;
  font-size: 28px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
  text-align: right;
  color: var(--ink);
}

.unit {
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-muted);
}

.status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 148px;
  margin: 0;
  padding: 8px 16px;
  border-radius: 999px;
  font-family: 'Prompt', sans-serif;
  font-size: 16px;
  font-weight: 600;
}

.status-icon {
  font-size: 22px;
}

.state-ok .status {
  background: var(--ok-fill);
  color: var(--ok-ink);
}

.state-slow .status {
  background: var(--slow-fill);
  color: var(--slow-ink);
}

.state-down .status {
  background: var(--down-fill);
  color: var(--down-ink);
}

.actions {
  display: flex;
}

.recheck {
  min-height: var(--tap-target);
  padding: 8px 24px;
  border: 1px solid var(--accent);
  border-radius: 12px;
  background: var(--accent);
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 500;
  color: var(--accent-ink);
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease;
}

.recheck:disabled {
  cursor: progress;
  opacity: 0.7;
}

.recheck:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
  .recheck:hover:not(:disabled) {
    background: var(--accent-strong);
    border-color: var(--accent-strong);
  }
}

@media (max-width: 767px) {
  .row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .usage {
    grid-column: 1 / -1;
    align-items: flex-start;
  }

  .name {
    grid-column: 1 / -1;
  }

  .ms {
    text-align: left;
  }

  .status {
    justify-self: end;
  }
}

@media (max-width: 480px) {
  .sb {
    padding-top: 16px;
  }

  .services {
    padding: 8px 16px;
  }

  .actions .recheck {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .recheck {
    transition: none;
  }
}
</style>
