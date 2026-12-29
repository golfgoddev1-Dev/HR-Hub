<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { formatThaiDate, formatThaiDateRange } from '../lib/thai-date.js'
import { postJson } from '../api.js'
import { peekCached } from '../lib/data-cache.js'
import {
  APPROVALS_TTL_MS,
  DATA_KEYS,
  applyApprovalDecision,
  errorTextOf,
  invalidateDecidedLeave,
  loaders,
  loadShared,
} from '../lib/shared-data.js'

const LOAD_ERROR = 'โหลดรายการรออนุมัติไม่สำเร็จ กรุณาลองใหม่'
const ACTION_ERROR = 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่'
const EMPTY = 'ไม่มีใบลาที่รอคุณอนุมัติ'

const loading = ref(true)
const errorMessage = ref('')
const actionError = ref('')
// The card the error belongs to, so it is shown beside the field that needs fixing.
const errorId = ref(null)
const notice = ref('')
let noticeTimer = 0
const results = ref([])
const busyId = ref(null)
const busyAction = ref('')
const notes = reactive({})

const route = useRoute()
const focusId = computed(() => (typeof route.query.focus === 'string' ? route.query.focus : ''))

const count = computed(() => results.value.length)

function daysText(item) {
  const days = Number(item.days)
  if (!Number.isFinite(days)) return '—'
  return Number.isInteger(days) ? `${days} วัน` : `${days} วัน (ครึ่งวัน)`
}

async function load() {
  loading.value = !peekCached(DATA_KEYS.approvals)
  errorMessage.value = ''
  try {
    await loadShared(DATA_KEYS.approvals, loaders.approvals, {
      ttlMs: APPROVALS_TTL_MS,
      onData: (data) => {
        results.value = Array.isArray(data.results) ? data.results : []
      },
    })
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

async function decide(item, action) {
  if (busyId.value) return
  actionError.value = ''
  errorId.value = item.id
  notice.value = ''

  const body = action === 'reject' ? { reason: (notes[item.id] ?? '').trim() } : {}
  if (action === 'reject' && body.reason.length === 0) {
    actionError.value = 'กรุณาระบุเหตุผลที่ไม่อนุมัติ'
    await nextTick()
    document.getElementById(`reason-${item.id}`)?.focus()
    return
  }

  const button = document.activeElement
  let decided = false
  let nextFocus = null
  busyId.value = item.id
  busyAction.value = action
  try {
    const { status, data } = await postJson(
      `/api/leave/requests/${encodeURIComponent(item.id)}/${action}`,
      body
    )
    if (status !== 200 || data.ok !== true) {
      actionError.value = typeof data.message === 'string' ? data.message : ACTION_ERROR
      return
    }
    const index = results.value.findIndex((row) => row.id === item.id)
    results.value = results.value.filter((row) => row.id !== item.id)
    nextFocus = results.value[index] ?? results.value[index - 1] ?? null
    decided = true
    delete notes[item.id]
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => (notice.value = ''), 5000)
    notice.value = `${action === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ'}ใบลา ${item.requestCode || ''} เรียบร้อย`
    // The badge drops here at once and in every other tab of this browser, and
    // the cached queue loses this row: no refetch is needed for the count.
    applyApprovalDecision(item.id)
    invalidateDecidedLeave()
  } catch {
    actionError.value = ACTION_ERROR
  } finally {
    busyId.value = null
    // The pressed button was disabled, and may be gone with its card, so focus is
    // handed on: the same button after an error, the next card after a decision.
    // A card, not its text field, so a phone does not open the keyboard.
    await nextTick()
    const target = decided
      ? document.getElementById(nextFocus ? `card-${nextFocus.id}` : 'approvals-title')
      : button
    target?.focus({ preventScroll: true })
  }
}

onMounted(load)
onBeforeUnmount(() => clearTimeout(noticeTimer))
</script>

<template>
    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 id="approvals-title" class="form-title" tabindex="-1">รออนุมัติ</h1>
          <p class="sub">
            เฉพาะใบลาที่คุณเป็นผู้อนุมัติ · อนุมัติหรือไม่อนุมัติได้ครั้งเดียวต่อใบลา
          </p>
        </div>
        <span class="count">{{ count }} รายการ</span>
      </div>

      <SkeletonList v-if="loading" />

      <v-alert v-else-if="errorMessage" type="error" variant="tonal">{{ errorMessage }}</v-alert>

      <p v-else-if="count === 0" class="empty">{{ EMPTY }}</p>

      <template v-else>
        <TransitionGroup name="decide" tag="section" class="list">
          <article
            v-for="item in results"
            :id="`card-${item.id}`"
            :key="item.id"
            tabindex="-1"
            :class="['card', { 'card-focus': item.id === focusId }]"
          >
            <div class="card-head">
              <div>
                <span class="code">{{ item.requestCode || '—' }}</span>
                <h2 class="type">{{ item.leaveTypeName || 'ไม่ระบุประเภท' }}</h2>
                <p class="requester">
                  {{ item.requester?.fullName || '—' }}
                  <span v-if="item.requester?.employeeCode">· {{ item.requester.employeeCode }}</span>
                  <span v-if="item.requester?.departmentName">· {{ item.requester.departmentName }}</span>
                </p>
              </div>
              <span class="badge">รออนุมัติ</span>
            </div>

            <dl class="facts">
              <div class="fact">
                <dt>ช่วงวันที่</dt>
                <dd>{{ formatThaiDateRange(item.startDate, item.endDate) }}</dd>
              </div>
              <div class="fact">
                <dt>จำนวนวัน</dt>
                <dd>{{ daysText(item) }}</dd>
              </div>
              <div class="fact">
                <dt>กลับมาทำงาน</dt>
                <dd>
                  {{ item.returnDate ? `${formatThaiDate(item.returnDate)} ${item.returnTime || ''}` : '—' }}
                </dd>
              </div>
              <div class="fact">
                <dt>กะ / OT</dt>
                <dd>{{ item.shiftCode || '—' }} · {{ item.otOption || '—' }}</dd>
              </div>
            </dl>

            <p v-if="item.otherTypeDetail" class="note">ประเภทอื่น ๆ: {{ item.otherTypeDetail }}</p>
            <p v-if="item.reason" class="note">เหตุผล: {{ item.reason }}</p>
            <div class="decision">
              <label class="form-label" :for="`reason-${item.id}`">เหตุผล (จำเป็นเมื่อไม่อนุมัติ)</label>
              <textarea
                :id="`reason-${item.id}`"
                v-model="notes[item.id]"
                class="form-control textarea"
                rows="2"
                maxlength="500"
                :aria-invalid="actionError && errorId === item.id ? 'true' : undefined"
                :aria-describedby="actionError && errorId === item.id ? `error-${item.id}` : undefined"
              ></textarea>
              <p
                v-if="actionError && errorId === item.id"
                :id="`error-${item.id}`"
                class="form-error"
                role="alert"
              >
                {{ actionError }}
              </p>

              <div class="actions">
                <button
                  type="button"
                  class="form-btn form-btn--primary"
                  :disabled="busyId !== null"
                  @click="decide(item, 'approve')"
                >
                  {{ busyId === item.id && busyAction === 'approve' ? 'กำลังบันทึก…' : 'อนุมัติ' }}
                </button>
                <button
                  type="button"
                  class="form-btn danger-btn"
                  :disabled="busyId !== null"
                  @click="decide(item, 'reject')"
                >
                  {{ busyId === item.id && busyAction === 'reject' ? 'กำลังบันทึก…' : 'ไม่อนุมัติ' }}
                </button>
              </div>
            </div>
          </article>
        </TransitionGroup>
      </template>

      <!-- Floats, so the cards never jump to make room for it. -->
      <div class="toast" role="status">
        <Transition name="toast"><p v-if="notice" class="toast-text">{{ notice }}</p></Transition>
      </div>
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

.count {
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.empty {
  margin: 0;
  font-size: 16px;
  color: var(--ink-body);
}

/* The region is always in the page, so a screen reader hears the text arrive. */
.toast {
  position: fixed;
  right: 16px;
  bottom: 24px;
  left: 16px;
  z-index: 5;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.toast-text {
  margin: 0;
  padding: 12px 24px;
  border: 1px solid #1c6b3f;
  border-radius: 999px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  font-weight: 600;
}

/* Clear of the phone dock. */
@media (max-width: 720px) {
  .toast {
    bottom: calc(100px + env(safe-area-inset-bottom));
  }
}

/* Block flow, not grid: a card that leaves is lifted out of the flow and keeps
   its place while the cards under it slide up. */
.list {
  position: relative;
}

.card {
  margin-bottom: 16px;
  padding: 24px;
  border-radius: 20px;
}

.card-focus {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.card-head {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;
}

.code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--ink-muted);
}

.type {
  margin: 4px 0 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.35;
}

.requester {
  margin: 4px 0 0;
  font-size: 15px;
  color: var(--ink-body);
}

.badge {
  padding: 4px 10px;
  border-radius: 999px;
  background: #fff2df;
  color: #8a4b06;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.facts {
  display: grid;
  gap: 12px 16px;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  margin: 16px 0 0;
  padding: 16px 0;
  border: solid var(--line);
  border-width: 1px 0;
}

.fact dt {
  font-size: 13px;
  color: var(--ink-muted);
}

.fact dd {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.note {
  margin: 12px 0 0;
  font-size: 15px;
  line-height: 1.6;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.decision {
  margin-top: 16px;
}

.textarea {
  resize: vertical;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
}

.actions .form-btn {
  min-width: 132px;
}

.danger-btn:not(:disabled) {
  --btn-fill: var(--danger);
  border-color: var(--danger);
  color: var(--danger);
}

@media (max-width: 520px) {
  .card {
    padding: 16px;
  }

  .actions .form-btn {
    flex: 1 1 0;
  }
}

@media (hover: hover) and (pointer: fine) {
  .danger-btn:not(:disabled):hover {
    background: var(--danger);
    color: var(--on-ink);
  }
}

/* `!important`: the shared sheet gives .card its own box-shadow transition. */
@media (prefers-reduced-motion: no-preference) {
  .decide-leave-active {
    position: absolute;
    right: 0;
    left: 0;
    transition: opacity var(--motion-release) ease, transform var(--motion-release) ease !important;
  }

  .decide-leave-to {
    opacity: 0;
    transform: translate3d(24px, 0, 0);
  }

  .toast-enter-active,
  .toast-leave-active {
    transition: opacity var(--motion-hover) var(--motion-ease), transform var(--motion-hover) var(--motion-ease);
  }

  .toast-enter-from,
  .toast-leave-to {
    opacity: 0;
    transform: translate3d(0, var(--motion-rise), 0);
  }

  .decide-move {
    transition: transform var(--motion-route) var(--motion-ease) !important;
  }
}
</style>
