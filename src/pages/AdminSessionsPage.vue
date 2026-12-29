<script setup>
// System-admin only: who is signed in right now, and which accounts are locked by
// failed PIN attempts. Signing someone out takes a second press to confirm; an
// unlock is one press because it only lets the person try their PIN again.
// Wording and reply reading live in src/lib/admin-sessions.js.
import AppLoader from '../components/AppLoader.vue'
import { computed, nextTick, onMounted, ref } from 'vue'
import { adminRoleLabel } from '../lib/admin-overview.js'
import {
  IDLE_MINUTES,
  REVOKE_ERROR,
  SESSIONS_LOAD_ERROR,
  SESSIONS_URL,
  UNLOCK_ERROR,
  isListTruncated,
  personName,
  readSessions,
  revokeUrl,
  unlockUrl,
} from '../lib/admin-sessions.js'
import { showNow } from '../lib/scroll-into-view.js'
import { formatBangkokTime } from '../time.js'

const data = ref(null)
const loading = ref(true)
const loadError = ref('')
const busyKey = ref('')
const confirmId = ref('')
const statusMessage = ref('')
const errorMessage = ref('')
const notice = ref(null)

const truncated = computed(() => isListTruncated(data.value))

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const response = await fetch(SESSIONS_URL, { credentials: 'same-origin' })
    const body = await response.json().catch(() => null)
    const parsed = response.ok ? readSessions(body) : null
    if (!parsed) {
      data.value = null
      loadError.value = typeof body?.message === 'string' ? body.message : SESSIONS_LOAD_ERROR
      return
    }
    data.value = parsed
  } catch {
    data.value = null
    loadError.value = SESSIONS_LOAD_ERROR
  } finally {
    loading.value = false
  }
}

// The button that was pressed is replaced, so focus moves to what replaced it.
async function askRevoke(id) {
  confirmId.value = id
  await nextTick()
  document.getElementById(`confirm-${id}`)?.focus()
}

async function cancelRevoke(id) {
  confirmId.value = ''
  await nextTick()
  document.getElementById(`revoke-${id}`)?.focus()
}

async function announce() {
  await showNow(notice)
  notice.value?.focus({ preventScroll: true })
}

async function post(url, key, failMessage, doneMessage) {
  if (busyKey.value) return
  busyKey.value = key
  statusMessage.value = ''
  errorMessage.value = ''
  try {
    const response = await fetch(url, { method: 'POST', credentials: 'same-origin' })
    const body = await response.json().catch(() => ({}))
    // 404 means someone else already signed it out: the list just needs a refresh.
    if (!response.ok && response.status !== 404) {
      errorMessage.value = typeof body.message === 'string' ? body.message : failMessage
      return
    }
    statusMessage.value = response.ok ? doneMessage : body.message
    confirmId.value = ''
    await load()
  } catch {
    errorMessage.value = failMessage
  } finally {
    busyKey.value = ''
    announce()
  }
}

function revoke(session) {
  return post(
    revokeUrl(session.id),
    session.id,
    REVOKE_ERROR,
    `ออกจากระบบให้ ${personName(session)} แล้ว`
  )
}

function unlock(person) {
  return post(
    unlockUrl(person.employeeId),
    person.employeeId,
    UNLOCK_ERROR,
    `ปลดล็อกบัญชีของ ${personName(person)} แล้ว`
  )
}

// The button is disabled while it works, which drops its focus; hand it back after.
async function refocus(button, run) {
  await run()
  button?.focus()
}

onMounted(load)
</script>

<template>
  <main class="content paper-page">
    <header class="head">
      <h1 class="form-title">เซสชันผู้ใช้</h1>
      <p class="sub">
        ดูว่าใครกำลังใช้งานระบบอยู่ ออกจากระบบให้ผู้ใช้ที่น่าสงสัย และปลดล็อกบัญชีที่ใส่ PIN ผิดครบ 5 ครั้ง
        รายชื่อแสดงเฉพาะผู้ที่ใช้งานภายใน {{ IDLE_MINUTES }} นาทีล่าสุด
      </p>
    </header>

    <p v-if="errorMessage" ref="notice" class="form-alert notice" role="alert" tabindex="-1">{{ errorMessage }}</p>
    <p v-else-if="statusMessage" ref="notice" class="notice notice-ok" role="status" tabindex="-1">{{ statusMessage }}</p>

    <div v-if="loading && !data" class="card"><AppLoader label="กำลังโหลด…" /></div>
    <p v-else-if="loadError" class="form-alert notice" role="alert">{{ loadError }}</p>

    <template v-if="data">
      <section class="card" aria-labelledby="locked-title">
        <h2 id="locked-title" class="card-title">บัญชีที่ถูกล็อก</h2>
        <p v-if="data.locked.length === 0" class="text">ไม่มีบัญชีที่ถูกล็อกในตอนนี้</p>
        <ul v-else class="rows">
          <li v-for="person in data.locked" :key="person.employeeId" class="row">
            <div class="who">
              <p class="name">{{ personName(person) }}</p>
              <p class="meta">ล็อกถึง {{ formatBangkokTime(person.lockedUntil) }}</p>
            </div>
            <div class="actions">
              <button
                type="button"
                class="form-btn form-btn--primary"
                :disabled="busyKey !== ''"
                :aria-label="`ปลดล็อกบัญชีของ ${personName(person)}`"
                @click="unlock(person)"
              >
                {{ busyKey === person.employeeId ? 'กำลังปลดล็อก…' : 'ปลดล็อก' }}
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section class="card" aria-labelledby="sessions-title">
        <h2 id="sessions-title" class="card-title">ผู้ที่กำลังใช้งาน</h2>
        <p v-if="data.sessions.length === 0" class="text">ไม่มีผู้ใช้งานในช่วง {{ IDLE_MINUTES }} นาทีล่าสุด</p>
        <ul v-else class="rows">
          <li v-for="session in data.sessions" :key="session.id" class="row">
            <div class="who">
              <p class="name">{{ personName(session) }}</p>
              <p class="meta meta-split">
                <span>{{ adminRoleLabel(session.role) }}</span>
                <span>ใช้งานล่าสุด {{ formatBangkokTime(session.lastActiveAt) }}</span>
                <span>เข้าสู่ระบบ {{ formatBangkokTime(session.createdAt) }}</span>
              </p>
            </div>
            <div class="actions">
              <span v-if="session.isOwn" class="own">เซสชันของคุณ</span>
              <template v-else-if="confirmId === session.id">
                <button
                  type="button"
                  :id="`confirm-${session.id}`"
                  class="form-btn form-btn--danger"
                  :disabled="busyKey !== ''"
                  :aria-label="`ยืนยันออกจากระบบให้ ${personName(session)}`"
                  @click="revoke(session)"
                >
                  {{ busyKey === session.id ? 'กำลังดำเนินการ…' : 'ยืนยันออกจากระบบ' }}
                </button>
                <button type="button" class="form-btn" :disabled="busyKey !== ''" @click="cancelRevoke(session.id)">
                  ยกเลิก
                </button>
              </template>
              <button
                v-else
                type="button"
                :id="`revoke-${session.id}`"
                class="form-btn"
                :disabled="busyKey !== ''"
                :aria-label="`ออกจากระบบให้ ${personName(session)}`"
                @click="askRevoke(session.id)"
              >
                ออกจากระบบ
              </button>
            </div>
          </li>
        </ul>
        <p v-if="truncated" class="text">
          แสดง {{ data.sessionsLimit }} รายการล่าสุดเท่านั้น อาจมีผู้ใช้งานอยู่อีก
        </p>
      </section>
    </template>

    <div class="refresh">
      <button type="button" class="form-btn" :disabled="loading || busyKey !== ''" @click="refocus($event.currentTarget, load)">
        {{ loading ? 'กำลังโหลด…' : 'โหลดใหม่' }}
      </button>
    </div>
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
  margin-bottom: 8px;
}

.notice {
  /* It is scrolled to while still rising, so the rise counts too. */
  scroll-margin-top: calc(var(--motion-rise) + 16px);
  margin: 0;
  overflow-wrap: anywhere;
}

.notice-ok {
  padding: 12px 16px;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.6;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 14px 0;
  border-top: 1px solid var(--line);
}

.row:first-child {
  border-top: 0;
}

.who {
  flex: 1 1 260px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.name {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
}

.meta {
  margin: 2px 0 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.meta-split {
  display: flex;
  flex-wrap: wrap;
  column-gap: 16px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.own {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-body);
}

.refresh .form-btn:not(:disabled) {
  background: var(--paper-raised);
}

@media (max-width: 480px) {
  .card {
    padding: 18px;
  }

  .actions {
    width: 100%;
  }

  .actions .form-btn {
    flex: 1 1 auto;
  }
}
</style>
