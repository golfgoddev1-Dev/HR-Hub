<script setup>
// System-admin only: are the push and email queues keeping up? Read-only; one
// request on open and one each time "ตรวจอีกครั้ง" is pressed. Wording and rules
// live in src/lib/admin-health.js.
import AppLoader from '../components/AppLoader.vue'
import { onMounted, ref } from 'vue'
import {
  HEALTH_FIGURES,
  HEALTH_LEVELS,
  HEALTH_LOAD_ERROR,
  HEALTH_QUEUES,
  HEALTH_URL,
  queueLevel,
  readHealth,
} from '../lib/admin-health.js'
import { formatBangkokDate, formatBangkokTime } from '../time.js'

const health = ref(null)
const loading = ref(true)
const errorMessage = ref('')

async function check() {
  loading.value = true
  errorMessage.value = ''
  try {
    const response = await fetch(HEALTH_URL, { credentials: 'same-origin' })
    const data = await response.json().catch(() => null)
    const parsed = response.ok ? readHealth(data) : null
    if (!parsed) {
      health.value = null
      errorMessage.value = typeof data?.message === 'string' ? data.message : HEALTH_LOAD_ERROR
      return
    }
    health.value = parsed
  } catch {
    health.value = null
    errorMessage.value = HEALTH_LOAD_ERROR
  } finally {
    loading.value = false
  }
}

function lastSent(queue) {
  if (!queue.lastSentAt) return 'ยังไม่เคยส่ง'
  return `${formatBangkokDate(queue.lastSentAt)} เวลา ${formatBangkokTime(queue.lastSentAt)}`
}

// The button is disabled while it works, which drops its focus; hand it back after.
async function refocus(button, run) {
  await run()
  button?.focus()
}

onMounted(check)
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">สถานะการส่งแจ้งเตือน</h1>
      <p class="sub">
        ดูว่าแจ้งเตือนและอีเมลของระบบใบลาส่งทันหรือไม่ ถ้ามีรายการค้างหรือส่งไม่สำเร็จ
        ให้ตรวจที่ Cloudflare และ Supabase ตามคู่มือ deploy
      </p>
      <p v-if="health" class="checked">
        ตรวจเมื่อ {{ formatBangkokTime(health.checkedAt) }}
      </p>
    </header>

    <div v-if="loading && !health" class="card"><AppLoader label="กำลังตรวจสถานะ…" /></div>
    <p v-else-if="errorMessage" class="form-alert page-alert" role="alert">{{ errorMessage }}</p>

    <template v-if="health">
      <section
        v-for="meta in HEALTH_QUEUES"
        :key="meta.key"
        class="card queue"
        :class="`level-${queueLevel(health.queues[meta.key])}`"
        :aria-labelledby="`queue-${meta.key}`"
      >
        <div class="queue-head">
          <div class="queue-name">
            <h2 :id="`queue-${meta.key}`" class="card-title">{{ meta.title }}</h2>
            <p class="text">{{ meta.note }}</p>
          </div>
          <p class="status" role="status">
            <span class="material-symbols-outlined status-icon" aria-hidden="true">
              {{ HEALTH_LEVELS[queueLevel(health.queues[meta.key])].icon }}
            </span>
            {{ HEALTH_LEVELS[queueLevel(health.queues[meta.key])].label }}
          </p>
        </div>

        <dl class="figures">
          <div v-for="figure in HEALTH_FIGURES" :key="figure.key" class="figure">
            <dt class="figure-label">{{ figure.label }}</dt>
            <dd class="figure-value">{{ health.queues[meta.key][figure.key] }}</dd>
          </div>
        </dl>

        <p class="text last">ส่งสำเร็จล่าสุด {{ lastSent(health.queues[meta.key]) }}</p>
      </section>
    </template>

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

.queue-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px 24px;
}

.queue-name {
  flex: 1 1 260px;
  min-width: 0;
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

.level-ok .status { background: #e6f4ec; color: #1c6b3f; }
.level-late .status { background: #fff2df; color: #8a4b06; }
.level-failed .status { background: #fdecec; color: #a01b1b; }

.figures {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin: 20px 0 16px;
}

.figure {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--edge);
}

.figure-label {
  font-size: 15px;
  line-height: 1.45;
  color: var(--ink-body);
}

.figure-value {
  margin: 6px 0 0;
  font: 600 36px/1.1 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

@media (max-width: 767px) {
  .figures {
    grid-template-columns: repeat(2, minmax(0, 1fr));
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
