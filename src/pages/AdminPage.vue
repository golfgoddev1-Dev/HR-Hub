<script setup>
import AppLoader from '../components/AppLoader.vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { getSession } from '../api.js'
import {
  ADMIN_SHORTCUTS,
  ADMIN_STATS,
  adminRoleLabel,
  allStatsUnavailable,
  formatStatValue,
  loadAdminStats,
} from '../lib/admin-overview.js'
import { invalidate } from '../lib/data-cache.js'
import { canOpenPath } from '../lib/route-access.js'
import {
  DATA_KEYS,
  PAGE_TTL_MS,
  loadShared,
} from '../lib/shared-data.js'

// Landing page for the system_admin role. All four numbers come from one
// read-only endpoint (/api/admin/overview, system_admin only); when that call
// fails the cards stay "—" instead of showing a substitute value.
const values = ref({})
const loading = ref(true)
const role = ref('')
const statsEl = ref(null)
const retryButton = ref(null)

const shortcuts = computed(() =>
  ADMIN_SHORTCUTS.map((item) => ({ ...item, openable: canOpenPath(role.value, item.to) }))
)

const emptyState = computed(() => loading.value === false && allStatsUnavailable(values.value))

/** Reads a JSON body, or null for any non-2xx answer (403 included). */
async function readJson(url) {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) return null
  return response.json().catch(() => null)
}

async function load() {
  loading.value = true
  try {
    // One read per minute at most: the numbers are counts, not live data.
    await loadShared(DATA_KEYS.adminOverview, () => loadAdminStats(readJson), {
      ttlMs: PAGE_TTL_MS,
      onData: (data) => {
        values.value = data
      },
    })
    // A failed answer is kept like any other, so drop it or a retry would only reread it.
    if (allStatsUnavailable(values.value)) invalidate(DATA_KEYS.adminOverview)
  } catch {
    values.value = {}
  } finally {
    loading.value = false
  }
}

// The retry button is replaced while it loads; focus goes back to it, or to the numbers.
async function retry() {
  await load()
  await nextTick()
  ;(retryButton.value ?? statsEl.value)?.focus()
}

onMounted(async () => {
  const session = await getSession()
  role.value = typeof session?.role === 'string' ? session.role : ''
  await load()
})
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">ภาพรวมผู้ดูแล</h1>
      <p class="sub">
        ตัวเลขมาจากข้อมูลจริงในระบบ และทางลัดไปหน้าที่ใช้ดูแลงานบุคคล
      </p>
      <p v-if="role" class="role">สิทธิ์: {{ adminRoleLabel(role) }}</p>
    </header>

    <section ref="statsEl" class="card stats" tabindex="-1" :aria-busy="loading ? 'true' : 'false'" aria-label="ตัวเลขสำคัญ">
      <AppLoader v-if="loading" label="กำลังโหลดข้อมูล…" />
      <template v-else>
        <dl class="ledger">
          <div v-for="stat in ADMIN_STATS" :key="stat.key" class="stat">
            <dt class="stat-label">
              <span class="material-symbols-outlined" aria-hidden="true">{{ stat.icon }}</span>
              {{ stat.label }}
            </dt>
            <dd class="stat-value">{{ formatStatValue(values[stat.key]) }}</dd>
            <dd class="stat-caption">{{ stat.caption }}</dd>
          </div>
        </dl>
        <div v-if="emptyState" class="failed">
          <p class="form-error" role="alert">โหลดตัวเลขไม่สำเร็จ กรุณาลองใหม่</p>
          <button ref="retryButton" type="button" class="form-btn" @click="retry">ลองใหม่</button>
        </div>
      </template>
    </section>

    <section class="card shortcuts" aria-labelledby="shortcuts-title">
      <h2 id="shortcuts-title" class="card-title">ทางลัด</h2>
      <ul class="links">
        <li v-for="item in shortcuts" :key="item.to">
          <component
            :is="item.openable ? RouterLink : 'div'"
            v-bind="item.openable ? { to: item.to } : { 'aria-disabled': 'true' }"
            class="link"
            :class="{ 'link-locked': !item.openable }"
          >
            <span class="material-symbols-outlined link-icon" aria-hidden="true">{{ item.icon }}</span>
            <span class="link-text">
              <span class="link-title">{{ item.label }}</span>
              <span class="link-desc">{{ item.description }}</span>
              <span v-if="!item.openable" class="link-desc">ต้องใช้สิทธิ์ HR</span>
            </span>
          </component>
        </li>
      </ul>
    </section>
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
  max-width: 1120px;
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


.role {
  margin: 6px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.card {
  min-width: 0;
  padding: 24px;
  border-radius: 20px;
}

.card-title {
  margin: 0 0 8px;
  font: 600 20px/1.3 'Prompt', sans-serif;
  color: var(--ink);
}

/* One ledger, not four boxes: the numbers read across as a single line. */
.ledger {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
}

.stat {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 4px 20px;
  border-left: 1px solid var(--line);
}

.stat:first-child {
  padding-left: 0;
  border-left: 0;
}

.stat-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.stat-value {
  margin: 12px 0 8px;
  font: 600 clamp(36px, 4.4vw, 56px)/1 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  color: var(--ink);
}

.stat-caption {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
}

.failed .form-error {
  margin: 0;
}

.links {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 16px;
  margin: 0 -12px;
  padding: 0;
  list-style: none;
}

.link {
  display: flex;
  gap: 14px;
  height: 100%;
  min-height: 72px;
  padding: 14px 12px;
  border-radius: 14px;
  color: var(--ink);
  text-decoration: none;
}

.link-icon {
  flex: none;
  font-size: 24px;
}

.link-text {
  display: grid;
  gap: 2px;
  align-content: start;
  min-width: 0;
}

.link-title {
  font: 600 16px/1.4 'Prompt', sans-serif;
}

a .link-title {
  text-decoration: underline;
  text-decoration-color: var(--edge);
  text-underline-offset: 4px;
}

.link-desc {
  font-size: 15px;
  line-height: 1.55;
  color: var(--ink-muted);
}

@media (hover: hover) and (pointer: fine) {
  a.link:hover {
    background: var(--paper-raised);
  }

  a.link:hover .link-title {
    text-decoration-color: var(--ink);
  }
}

@media (max-width: 900px) {
  .ledger {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 28px;
  }

  .stat:nth-child(odd) {
    padding-left: 0;
    border-left: 0;
  }
}

@media (max-width: 640px) {
  .card {
    padding: 18px;
  }

  .links {
    grid-template-columns: minmax(0, 1fr);
  }

  .stat {
    padding-right: 12px;
  }

  .stat:nth-child(even) {
    padding: 4px 0 4px 14px;
  }
}
</style>
