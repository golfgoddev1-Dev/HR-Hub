<script setup>
import AppLoader from '../components/AppLoader.vue'
import { onMounted, ref } from 'vue'
import { formatThaiDateLong } from '../lib/thai-date.js'
import { postJson } from '../api.js'
import { getCached, peekCached } from '../lib/data-cache.js'
import {
  DATA_KEYS,
  SHARED_TTL_MS,
  dataKey,
  errorTextOf,
  invalidateLeaveHolidays,
  loaders,
  loadShared,
} from '../lib/shared-data.js'

const LOAD_ERROR = 'โหลดวันหยุดไม่สำเร็จ กรุณาลองใหม่'
const SAVE_ERROR = 'บันทึกไม่สำเร็จ กรุณาลองใหม่'

const loading = ref(true)
const errorMessage = ref('')
const addError = ref('')
const listTitle = ref(null)
const notice = ref('')
const holidays = ref([])

const holidayDate = ref('')
const name = ref('')
const saving = ref(false)
const busyId = ref(null)

async function load() {
  const key = dataKey.hrHolidays()
  loading.value = !peekCached(key)
  errorMessage.value = ''
  try {
    await loadShared(key, loaders.hrHolidays(), {
      ttlMs: SHARED_TTL_MS,
      onData: (data) => {
        holidays.value = Array.isArray(data.holidays) ? data.holidays : []
      },
    })
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
  } finally {
    loading.value = false
  }
}

async function add() {
  if (saving.value || !holidayDate.value) return
  saving.value = true
  notice.value = ''
  addError.value = ''
  try {
    const { status, data } = await postJson('/api/leave/hr/holidays', {
      holiday_date: holidayDate.value,
      name: name.value.trim() || null,
    })
    if (status !== 201 || data.ok !== true) {
      addError.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    notice.value = 'เพิ่มวันหยุดแล้ว'
    holidayDate.value = ''
    name.value = ''
    // Every holiday reader (form, calendar, catalog) must see the new date.
    invalidateLeaveHolidays()
    await load()
  } catch {
    addError.value = SAVE_ERROR
  } finally {
    saving.value = false
  }
}

// holidays is keyed by holiday_date (there is no id column).
async function remove(item) {
  if (busyId.value || !item.holiday_date) return
  busyId.value = item.holiday_date
  notice.value = ''
  errorMessage.value = ''
  try {
    const { status, data } = await postJson(
      `/api/leave/hr/holidays/${encodeURIComponent(item.holiday_date)}/delete`,
      {}
    )
    if (status !== 200 || data.ok !== true) {
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    notice.value = 'ลบวันหยุดแล้ว'
    invalidateLeaveHolidays()
    await load()
    // The pressed button left with its row, so focus moves to the list's title.
    listTitle.value?.focus({ preventScroll: true })
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    busyId.value = null
  }
}

onMounted(load)
</script>

<template>

    <main class="content paper-page">
      <div class="head">
        <div>
          <h1 class="form-title">วันหยุดบริษัท</h1>
          <p class="sub">
            วันทำการ = จันทร์–เสาร์ ไม่นับวันอาทิตย์และวันในรายการนี้ ·
            การเพิ่ม/ลบมีผลกับการคำนวณใบลาครั้งถัดไป
          </p>
        </div>
      </div>

      <section class="card">
        <h2 class="card-title">เพิ่มวันหยุด</h2>
        <div class="row">
          <div class="field">
            <label class="form-label" for="holiday-date">วันที่</label>
            <input id="holiday-date" v-model="holidayDate" class="form-control" type="date" />
          </div>
          <div class="field">
            <label class="form-label" for="holiday-name">ชื่อวันหยุด (ไม่บังคับ)</label>
            <input id="holiday-name" v-model="name" class="form-control" type="text" maxlength="100" placeholder="เช่น วันสงกรานต์" />
          </div>
        </div>
        <p v-if="addError" class="form-alert" role="alert">{{ addError }}</p>
        <button type="button" class="form-btn form-btn--primary" :disabled="saving || !holidayDate" @click="add">
          {{ saving ? 'กำลังบันทึก…' : 'เพิ่มวันหยุด' }}
        </button>
      </section>

      <section class="card">
        <h2 ref="listTitle" class="card-title" tabindex="-1">รายการวันหยุด</h2>

        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>

        <AppLoader v-if="loading && holidays.length === 0" label="กำลังโหลด…" />
        <p v-else-if="holidays.length === 0" class="form-hint">ยังไม่มีวันหยุดในระบบ</p>

        <TransitionGroup v-else tag="div" name="holiday" class="list">
          <div v-for="item in holidays" :key="item.holiday_date" class="row-item">
            <div class="row-main">
              <span class="row-name">{{ formatThaiDateLong(item.holiday_date) }}</span>
              <span class="row-meta">{{ item.name || 'ไม่ระบุชื่อ' }}</span>
            </div>
            <button
              type="button"
              class="form-btn form-btn--danger"
              :aria-label="`ลบวันหยุด ${formatThaiDateLong(item.holiday_date)}`"
              :disabled="!item.holiday_date || busyId === item.holiday_date"
              @click="remove(item)"
            >
              {{ busyId === item.holiday_date ? 'กำลังลบ…' : 'ลบ' }}
            </button>
          </div>
        </TransitionGroup>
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

.card-title:focus {
  outline: none;
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
  margin-bottom: 20px;
}

.field {
  min-width: 0;
}

.notice {
  margin: 0 0 16px;
  padding: 12px 16px;
  border: 1px solid #1c6b3f;
  border-radius: 12px;
  background: #e6f4ec;
  color: #1c6b3f;
  font-size: 15px;
  line-height: 1.6;
}

.list {
  position: relative;
}

.row-item {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 0;
}

.row-item + .row-item {
  border-top: 1px solid var(--line);
}

.row-main {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.row-name {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.row-meta {
  font-size: 14px;
  color: var(--ink-muted);
}

@media (max-width: 480px) {
  .card > .form-btn {
    width: 100%;
  }
}

/* A new date fades in; a deleted one slides out while the rest close the gap. */
@media (prefers-reduced-motion: no-preference) {
  .holiday-enter-active,
  .holiday-move {
    transition: opacity var(--motion-hover) var(--motion-ease), transform var(--motion-hover) var(--motion-ease);
  }

  .holiday-leave-active {
    position: absolute;
    right: 0;
    left: 0;
    transition: opacity var(--motion-release) ease, transform var(--motion-release) ease;
  }

  .holiday-enter-from {
    opacity: 0;
    transform: translate3d(0, 12px, 0);
  }

  .holiday-leave-to {
    opacity: 0;
    transform: translate3d(24px, 0, 0);
  }
}
</style>
