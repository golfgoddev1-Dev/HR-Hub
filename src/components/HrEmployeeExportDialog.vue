<script setup>
// The export picker: three columns travel in every file, the rest are chosen
// here. It lives outside EmployeeDirectoryManager.vue on purpose — the finder
// keeps its one search and one request, and this dialog owns the only checkboxes.
//
// The file is built by the Worker (GET /api/hr/employees/export), so nothing of
// xlsx enters the page chunk. The request carries column keys, never headings
// and never a national ID.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { focusPanel, restoreFocus, trapTabKey } from '../lib/dialog-focus.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  // The finder's current search: 2 characters or more narrows the export.
  query: { type: String, default: '' },
})

const emit = defineEmits(['close', 'exported'])

const MIN_LENGTH = 2
const EXPORT_ERROR = 'ส่งออกไม่สำเร็จ กรุณาลองใหม่'

const FIXED_COLUMNS = ['รหัสพนักงาน', 'ชื่อ-นามสกุล', 'แผนก']

// Keys match the Worker's allowlist; the order here is the order in the file.
const OPTIONAL_COLUMNS = [
  { key: 'position', label: 'ตำแหน่ง' },
  { key: 'email', label: 'อีเมล' },
  { key: 'phone', label: 'เบอร์โทร' },
  { key: 'status', label: 'สถานะการใช้งาน' },
  { key: 'joined', label: 'วันที่บันทึกในระบบ' },
]

const chosen = ref({})
const busy = ref(false)
const errorMessage = ref('')

const dialogPanel = ref(null)
const cancelButton = ref(null)
let opener = null

const searchText = computed(() => props.query.replace(/\s+/g, ' ').trim())

const scopeText = computed(() =>
  searchText.value.length >= MIN_LENGTH
    ? `ส่งออกเฉพาะผลที่ตรงกับคำค้น “${searchText.value}”`
    : 'ส่งออกพนักงานทุกคนในระบบ'
)

/**
 * `/api/hr/employees/export?columns=position,email&q=…` with only what is
 * ticked. The comma is left readable: URLSearchParams would send %2C.
 */
function exportUrl() {
  const keys = OPTIONAL_COLUMNS.filter((column) => chosen.value[column.key] === true).map(
    (column) => column.key
  )
  const parts = []
  if (keys.length > 0) parts.push(`columns=${keys.join(',')}`)
  if (searchText.value.length >= MIN_LENGTH) parts.push(`q=${encodeURIComponent(searchText.value)}`)
  return parts.length > 0
    ? `/api/hr/employees/export?${parts.join('&')}`
    : '/api/hr/employees/export'
}

function fileNameOf(disposition) {
  const match = /filename="([^"]+)"/.exec(String(disposition ?? ''))
  if (match) return match[1]
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
  return `employees-export-${today}.xlsx`
}

function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

async function download() {
  if (busy.value) return
  busy.value = true
  errorMessage.value = ''
  try {
    const response = await fetch(exportUrl(), { credentials: 'same-origin' })
    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      errorMessage.value = typeof data.message === 'string' ? data.message : EXPORT_ERROR
      return
    }

    const blob = await response.blob()
    const count = Number(response.headers.get('X-Export-Count'))
    const truncated = response.headers.get('X-Export-Truncated') === '1'
    saveBlob(blob, fileNameOf(response.headers.get('Content-Disposition')))
    emit('exported', { count: Number.isFinite(count) ? count : null, truncated })
    // The export finished, so close() must not read this as a mid-export close.
    busy.value = false
    close()
  } catch {
    errorMessage.value = EXPORT_ERROR
  } finally {
    busy.value = false
  }
}

function close() {
  if (busy.value) return
  emit('close')
}

function onScrimClick() {
  close()
}

// Escape closes, Tab and Shift+Tab cycle through the dialog's own controls.
function onKeydown(event) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  trapTabKey(event, dialogPanel.value)
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      errorMessage.value = ''
      opener = document.activeElement
      document.addEventListener('keydown', onKeydown)
      await Promise.resolve()
      focusPanel(dialogPanel.value, cancelButton.value)
      return
    }
    document.removeEventListener('keydown', onKeydown)
    const previous = opener
    opener = null
    restoreFocus(previous)
  }
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="layer" appear>
    <div v-if="open" class="export-scrim" @click.self="onScrimClick">
      <div
        ref="dialogPanel"
        class="export-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        aria-describedby="export-scope"
        tabindex="-1"
      >
        <h2 id="export-title" class="export-title">ส่งออกข้อมูลพนักงานเป็น Excel</h2>
        <p id="export-scope" class="export-scope">{{ scopeText }}</p>
        <p class="export-note">ไฟล์ .xlsx ชีต “รายชื่อพนักงาน” · ไม่รวมเลขบัตรประชาชน</p>

        <section class="export-group" aria-labelledby="export-fixed">
          <h3 id="export-fixed" class="export-label">คอลัมน์บังคับ (มีทุกไฟล์)</h3>
          <ul class="fixed-list">
            <li v-for="name in FIXED_COLUMNS" :key="name" class="fixed-item">
              <span class="fixed-mark" aria-hidden="true">✓</span>
              <span>{{ name }}</span>
            </li>
          </ul>
        </section>

        <fieldset class="export-group export-choice">
          <legend class="export-label">คอลัมน์เพิ่มเติม</legend>
          <label v-for="column in OPTIONAL_COLUMNS" :key="column.key" class="choice">
            <input v-model="chosen[column.key]" type="checkbox" :value="true" />
            <span class="choice-label">{{ column.label }}</span>
          </label>
        </fieldset>

        <p v-if="errorMessage" class="export-error" role="alert">{{ errorMessage }}</p>

        <div class="export-actions">
          <button
            ref="cancelButton"
            type="button"
            class="export-btn ghost"
            :disabled="busy"
            @click="close"
          >
            ยกเลิก
          </button>
          <button type="button" class="export-btn primary" :disabled="busy" @click="download">
            {{ busy ? 'กำลังส่งออก…' : 'ส่งออก Excel' }}
          </button>
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style>
:root {
  --export-edge: rgba(33, 33, 33, 0.14);
  --export-shadow: var(--paper-shadow);
}

.export-scrim {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(33, 33, 33, 0.45);
  overflow-y: auto;
}
</style>

<style scoped>
.export-card {
  width: min(520px, 100%);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 24px;
  border: 1px solid var(--export-edge);
  border-radius: 20px;
  background-color: var(--paper);
  box-shadow: var(--export-shadow);
  color: var(--ink);
  font-family: 'Sarabun', sans-serif;
}

.export-card:focus {
  outline: none;
}

.export-title {
  margin: 0 0 8px;
  font-family: var(--font-title);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

.export-scope {
  margin: 0 0 4px;
  font-size: 15px;
  line-height: 1.55;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.export-note {
  margin: 0 0 16px;
  font-family: 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.export-group {
  margin: 0 0 16px;
  padding: 0;
  border: none;
}

.export-label {
  margin: 0 0 8px;
  padding: 0;
  font-family: 'IBM Plex Sans Thai', 'Sarabun', sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.02em;
  color: var(--ink-muted);
}

.fixed-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.fixed-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--export-edge);
  border-radius: 999px;
  background: var(--paper-raised);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink);
}

.fixed-mark {
  color: #1c6b3f;
  font-weight: 700;
}

.export-choice {
  display: grid;
  gap: 2px;
}

.choice {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  cursor: pointer;
}

.choice input {
  width: 20px;
  height: 20px;
  margin: 0;
  accent-color: var(--ink);
  cursor: pointer;
}

.choice input:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
}

.choice-label {
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink);
}

.export-error {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #fdecec;
  font-size: 14px;
  line-height: 1.5;
  color: var(--danger);
}

.export-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.export-btn {
  min-height: 44px;
  padding: 0 18px;
  border-radius: 999px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--motion-release) ease,
    color var(--motion-release) ease;
}

.export-btn.ghost {
  border: 1px solid var(--ink);
  background: transparent;
  color: var(--ink);
}

.export-btn.primary {
  border: 1px solid var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

.export-btn:disabled {
  border-color: transparent;
  background: #ddd5d2;
  color: var(--ink-muted);
  cursor: not-allowed;
}

.export-btn:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
}

/* Hover and press are for a real mouse only: a finger gets no hover state. */
@media (hover: hover) and (pointer: fine) {
  .export-btn.ghost:not(:disabled):hover {
    background: var(--ink);
    color: var(--on-ink);
  }

  .export-btn.primary:not(:disabled):hover {
    background: var(--ink-body);
    border-color: var(--ink-body);
  }

  .choice:hover {
    background: var(--paper-raised);
  }
}

@media (prefers-reduced-motion: reduce) {
  .export-btn,
  .choice {
    transition: none;
  }
}

/* Phones: the card becomes the whole width of the sheet. */
@media (max-width: 480px) {
  .export-card {
    padding: 20px;
    border-radius: 16px;
  }

  .export-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
}
</style>
