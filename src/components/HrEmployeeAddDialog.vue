<script setup>
// Add one new hire (HR only). The Worker applies the import's rules to this
// form (POST /api/hr/directory/employees): the same code format, prefix list,
// required names, department, 13-digit national ID with check digit and the
// same duplicate checks, and the person is written active with no PIN. Their
// first PIN is issued on /hr/employees/password, which the success view says.
//
// Loaded on demand like the export dialog, so the manage page chunk does not
// grow for HR who never adds anyone.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { focusPanel, restoreFocus, trapTabKey } from '../lib/dialog-focus.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  // API base of the HR directory, e.g. /api/hr/directory.
  base: { type: String, required: true },
  departments: { type: Array, default: () => [] },
  positions: { type: Array, default: () => [] },
})

const emit = defineEmits(['close', 'created'])

const SAVE_ERROR = 'เพิ่มพนักงานไม่สำเร็จ กรุณาลองใหม่'
const PREFIX_ERROR = 'โหลดรายการคำนำหน้าไม่สำเร็จ กรุณาปิดแล้วเปิดใหม่'
const CODE_HINT = 'รูปแบบ ABC-12345 (อักษรอังกฤษพิมพ์ใหญ่ 3 ตัว ขีด ตัวเลข 5 หลัก)'
const ID_HINT = 'ตัวเลข 13 หลัก ระบบตรวจเลขตรวจสอบหลักสุดท้ายและเก็บแบบเข้ารหัส'
const PIN_NOTE =
  'พนักงานใหม่ยังเข้าสู่ระบบไม่ได้จนกว่าฝ่ายบุคคลจะออกรหัสผ่าน (PIN) ชั่วคราว 6 หลักให้ที่หน้า “จัดการรหัสผ่านพนักงาน” แล้วพนักงานต้องเปลี่ยน PIN เองในการเข้าสู่ระบบครั้งแรก'

function emptyForm() {
  return {
    employeeCode: '',
    namePrefix: '',
    firstName: '',
    lastName: '',
    nationalId: '',
    email: '',
    phone: '',
    departmentId: '',
    positionId: '',
  }
}

const form = ref(emptyForm())
const prefixes = ref([])
const prefixLoading = ref(false)
const prefixError = ref('')
const busy = ref(false)
const errorMessage = ref('')
const errors = ref({})
const created = ref(null)

const dialogPanel = ref(null)
const firstField = ref(null)
const doneButton = ref(null)
let opener = null
let prefixSeq = 0

const canSubmit = computed(
  () =>
    !busy.value &&
    !prefixLoading.value &&
    prefixes.value.length > 0 &&
    props.departments.length > 0 &&
    form.value.employeeCode.trim().length > 0 &&
    form.value.namePrefix.length > 0 &&
    form.value.firstName.trim().length > 0 &&
    form.value.lastName.trim().length > 0 &&
    form.value.nationalId.length === 13 &&
    form.value.departmentId.length > 0
)

function onCodeInput(event) {
  // Codes are stored upper case (ABC-12345); typing lower case is forgiven.
  const value = String(event?.target?.value ?? '').toUpperCase()
  form.value.employeeCode = value
  if (event?.target) event.target.value = value
}

function onNationalIdInput(event) {
  const digits = String(event?.target?.value ?? '').replace(/\D/g, '').slice(0, 13)
  form.value.nationalId = digits
  if (event?.target) event.target.value = digits
}

async function loadPrefixes() {
  if (prefixes.value.length > 0) return
  const seq = ++prefixSeq
  prefixLoading.value = true
  prefixError.value = ''
  try {
    const response = await fetch(`${props.base}/name-prefixes`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    const data = await response.json().catch(() => ({}))
    if (seq !== prefixSeq) return
    if (!response.ok || data.ok !== true || !Array.isArray(data.prefixes)) {
      prefixError.value = typeof data.message === 'string' ? data.message : PREFIX_ERROR
      return
    }
    prefixes.value = data.prefixes.filter((name) => typeof name === 'string' && name.length > 0)
  } catch {
    if (seq === prefixSeq) prefixError.value = PREFIX_ERROR
  } finally {
    if (seq === prefixSeq) prefixLoading.value = false
  }
}

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  errorMessage.value = ''
  errors.value = {}
  try {
    const response = await fetch(`${props.base}/employees`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeCode: form.value.employeeCode.trim(),
        namePrefix: form.value.namePrefix,
        firstName: form.value.firstName.trim(),
        lastName: form.value.lastName.trim(),
        nationalId: form.value.nationalId,
        email: form.value.email.trim() || null,
        phone: form.value.phone.trim() || null,
        departmentId: form.value.departmentId,
        positionId: form.value.positionId || null,
      }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true || !data.employee) {
      errors.value = data.errors && typeof data.errors === 'object' ? data.errors : {}
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    created.value = data.employee
    // The national ID leaves the page as soon as it is saved.
    form.value = emptyForm()
    emit('created', data.employee)
    await Promise.resolve()
    doneButton.value?.focus()
  } catch {
    errorMessage.value = SAVE_ERROR
  } finally {
    busy.value = false
  }
}

function addAnother() {
  created.value = null
  errors.value = {}
  errorMessage.value = ''
  form.value = emptyForm()
  Promise.resolve().then(() => firstField.value?.focus())
}

function createdName(employee) {
  const name = employee?.fullName || ''
  const prefix = employee?.namePrefix
  return prefix && !name.startsWith(prefix) ? `${prefix} ${name}` : name
}

function close() {
  if (busy.value) return
  emit('close')
}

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
  async (open, wasOpen) => {
    if (open) {
      form.value = emptyForm()
      errors.value = {}
      errorMessage.value = ''
      created.value = null
      opener = document.activeElement
      document.addEventListener('keydown', onKeydown)
      loadPrefixes()
      await Promise.resolve()
      focusPanel(dialogPanel.value, firstField.value)
      return
    }
    if (!wasOpen) return
    document.removeEventListener('keydown', onKeydown)
    // Nothing typed (a national ID above all) outlives the dialog.
    form.value = emptyForm()
    const previous = opener
    opener = null
    restoreFocus(previous)
  },
  // Immediate: the dialog is fetched on first use and mounts already open.
  { immediate: true }
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="layer" appear>
    <div v-if="open" class="add-scrim" @click.self="close">
      <div
        ref="dialogPanel"
        class="add-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-title"
        aria-describedby="add-sub"
        tabindex="-1"
      >
        <template v-if="created">
          <h2 id="add-title" class="add-title">เพิ่มพนักงานแล้ว</h2>
          <p id="add-sub" class="add-sub" role="status">
            {{ createdName(created) }} · <span class="add-code">{{ created.employeeCode }}</span>
          </p>
          <div class="add-next">
            <span class="material-symbols-outlined" aria-hidden="true">password</span>
            <div>
              <p class="add-next-title">ขั้นตอนถัดไป: ออก PIN ชั่วคราว</p>
              <p class="add-next-text">{{ PIN_NOTE }}</p>
              <RouterLink to="/hr/employees/password" class="add-link" @click="close">
                ไปหน้าจัดการรหัสผ่านพนักงาน
              </RouterLink>
            </div>
          </div>
          <div class="add-actions">
            <button type="button" class="add-btn ghost" @click="addAnother">เพิ่มอีกคน</button>
            <button ref="doneButton" type="button" class="add-btn primary" @click="close">เสร็จสิ้น</button>
          </div>
        </template>

        <template v-else>
          <h2 id="add-title" class="add-title">เพิ่มพนักงานใหม่</h2>
          <p id="add-sub" class="add-sub">
            กรอกข้อมูลตามกฎเดียวกับการนำเข้าไฟล์ · ช่องที่มี * ต้องกรอก
          </p>

          <p v-if="prefixError" class="add-error" role="alert">{{ prefixError }}</p>
          <p v-if="!departments.length" class="add-error" role="alert">
            ยังโหลดรายการแผนกไม่ได้ กรุณาปิดแล้วลองใหม่
          </p>

          <form class="add-grid" novalidate @submit.prevent="submit">
            <label class="add-field">
              <span class="add-label">รหัสพนักงาน *</span>
              <input
                ref="firstField"
                :value="form.employeeCode"
                type="text"
                maxlength="9"
                autocomplete="off"
                spellcheck="false"
                placeholder="ABC-12345"
                :disabled="busy"
                :aria-invalid="errors.employeeCode ? 'true' : 'false'"
                @input="onCodeInput"
              />
              <span class="add-hint">{{ CODE_HINT }}</span>
              <span v-if="errors.employeeCode" class="add-field-error">{{ errors.employeeCode }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">คำนำหน้า *</span>
              <select
                v-model="form.namePrefix"
                :disabled="busy || prefixLoading || !prefixes.length"
                :aria-invalid="errors.namePrefix ? 'true' : 'false'"
              >
                <option value="" disabled>{{ prefixLoading ? 'กำลังโหลด…' : 'เลือกคำนำหน้า' }}</option>
                <option v-for="name in prefixes" :key="name" :value="name">{{ name }}</option>
              </select>
              <span v-if="errors.namePrefix" class="add-field-error">{{ errors.namePrefix }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">ชื่อ *</span>
              <input
                v-model="form.firstName"
                type="text"
                maxlength="60"
                autocomplete="off"
                :disabled="busy"
                :aria-invalid="errors.firstName ? 'true' : 'false'"
              />
              <span v-if="errors.firstName" class="add-field-error">{{ errors.firstName }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">นามสกุล *</span>
              <input
                v-model="form.lastName"
                type="text"
                maxlength="60"
                autocomplete="off"
                :disabled="busy"
                :aria-invalid="errors.lastName ? 'true' : 'false'"
              />
              <span v-if="errors.lastName" class="add-field-error">{{ errors.lastName }}</span>
            </label>

            <label class="add-field add-wide">
              <span class="add-label">เลขบัตรประชาชน *</span>
              <input
                :value="form.nationalId"
                type="text"
                inputmode="numeric"
                maxlength="13"
                autocomplete="off"
                placeholder="เลขบัตรประชาชน 13 หลัก"
                :disabled="busy"
                :aria-invalid="errors.nationalId ? 'true' : 'false'"
                @input="onNationalIdInput"
              />
              <span class="add-hint">{{ ID_HINT }}</span>
              <span v-if="errors.nationalId" class="add-field-error">{{ errors.nationalId }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">อีเมล <span class="add-optional">(ไม่บังคับ)</span></span>
              <input
                v-model="form.email"
                type="email"
                inputmode="email"
                autocomplete="off"
                :disabled="busy"
                :aria-invalid="errors.email ? 'true' : 'false'"
              />
              <span v-if="errors.email" class="add-field-error">{{ errors.email }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">เบอร์โทร <span class="add-optional">(ไม่บังคับ)</span></span>
              <input
                v-model="form.phone"
                type="tel"
                inputmode="tel"
                autocomplete="off"
                placeholder="08X-XXX-XXXX"
                :disabled="busy"
                :aria-invalid="errors.phone ? 'true' : 'false'"
              />
              <span v-if="errors.phone" class="add-field-error">{{ errors.phone }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">แผนก *</span>
              <select
                v-model="form.departmentId"
                :disabled="busy || !departments.length"
                :aria-invalid="errors.departmentId ? 'true' : 'false'"
              >
                <option value="" disabled>เลือกแผนก</option>
                <option v-for="dept in departments" :key="dept.id" :value="dept.id">{{ dept.name }}</option>
              </select>
              <span v-if="errors.departmentId" class="add-field-error">{{ errors.departmentId }}</span>
            </label>

            <label class="add-field">
              <span class="add-label">ตำแหน่ง <span class="add-optional">(ไม่บังคับ)</span></span>
              <select v-model="form.positionId" :disabled="busy">
                <option value="">— ไม่ระบุตำแหน่ง —</option>
                <option v-for="pos in positions" :key="pos.id" :value="pos.id">{{ pos.name }}</option>
              </select>
              <span v-if="errors.positionId" class="add-field-error">{{ errors.positionId }}</span>
            </label>
          </form>

          <p class="add-note">
            <span class="material-symbols-outlined" aria-hidden="true">info</span>
            <span>พนักงานใหม่มีสถานะ “ใช้งาน” ทันที แต่ยังไม่มี PIN — หลังบันทึก ให้ออก PIN ชั่วคราวที่หน้าจัดการรหัสผ่านพนักงาน</span>
          </p>

          <p v-if="errorMessage" class="add-error" role="alert">{{ errorMessage }}</p>

          <div class="add-actions">
            <button type="button" class="add-btn ghost" :disabled="busy" @click="close">ยกเลิก</button>
            <button type="button" class="add-btn primary" :disabled="!canSubmit" @click="submit">
              {{ busy ? 'กำลังเพิ่ม…' : 'เพิ่มพนักงาน' }}
            </button>
          </div>
        </template>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style>
.add-scrim {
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
.add-card {
  width: min(620px, 100%);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 24px;
  border: 1px solid var(--paper-edge);
  border-radius: 20px;
  background-color: var(--paper);
  box-shadow: var(--paper-shadow);
  color: var(--ink);
  font-family: 'Sarabun', sans-serif;
}

.add-card:focus {
  outline: none;
}

.add-title {
  margin: 0 0 6px;
  font-family: var(--font-title);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

.add-sub {
  margin: 0 0 16px;
  font-size: 15px;
  line-height: 1.55;
  color: var(--ink-body);
  overflow-wrap: anywhere;
}

.add-code {
  font-family: 'IBM Plex Sans', 'Sarabun', sans-serif;
  font-weight: 600;
}

.add-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 16px;
  margin: 0 0 16px;
}

.add-wide {
  grid-column: 1 / -1;
}

.add-field {
  display: grid;
  align-content: start;
  gap: 6px;
  min-width: 0;
}

.add-label {
  font-family: 'Prompt', sans-serif;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ink);
}

.add-optional {
  font-family: 'Sarabun', sans-serif;
  font-weight: 400;
  color: var(--ink-muted);
}

.add-field input,
.add-field select {
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--paper-raised);
  font-family: 'Sarabun', sans-serif;
  font-size: 16px;
  color: var(--ink);
}

.add-field input:focus-visible,
.add-field select:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
}

.add-field input[aria-invalid='true'],
.add-field select[aria-invalid='true'] {
  border-color: var(--danger);
}

.add-field input:disabled,
.add-field select:disabled {
  background: var(--paper);
}

.add-hint {
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.add-field-error {
  font-size: 13px;
  line-height: 1.5;
  color: var(--danger);
}

.add-note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 0 16px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--paper-raised);
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink);
}

.add-note .material-symbols-outlined {
  font-size: 20px;
  color: var(--ink);
}

.add-next {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin: 0 0 20px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.add-next .material-symbols-outlined {
  font-size: 24px;
  color: var(--ink);
}

.add-next-title {
  margin: 0 0 4px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.add-next-text {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-body);
}

.add-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-family: 'Prompt', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.add-link:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
  border-radius: 6px;
}

.add-error {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #fdecec;
  font-size: 14px;
  line-height: 1.5;
  color: var(--danger);
}

.add-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.add-btn {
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

.add-btn.ghost {
  border: 1px solid var(--ink);
  background: transparent;
  color: var(--ink);
}

.add-btn.primary {
  border: 1px solid var(--ink);
  background: var(--ink);
  color: var(--on-ink);
}

.add-btn:disabled {
  border-color: transparent;
  background: #ddd5d2;
  color: var(--ink-muted);
  cursor: not-allowed;
}

.add-btn:focus-visible {
  outline: 2px solid var(--motion-focus);
  outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
  .add-btn.ghost:not(:disabled):hover {
    background: var(--ink);
    color: var(--on-ink);
  }

  .add-btn.primary:not(:disabled):hover {
    background: var(--ink-body);
    border-color: var(--ink-body);
  }
}

@media (prefers-reduced-motion: reduce) {
  .add-btn {
    transition: none;
  }
}

/* Phones: one column, the card fills the sheet. */
@media (max-width: 600px) {
  .add-card {
    padding: 20px;
    border-radius: 16px;
  }

  .add-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .add-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
}
</style>
