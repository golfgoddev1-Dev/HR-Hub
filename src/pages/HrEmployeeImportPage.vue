<script setup>
import { computed, ref } from 'vue'

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_DATA_ROWS = 500
const LOAD_ERROR = 'ไม่สามารถตรวจไฟล์ได้ กรุณาลองใหม่'
const SAVE_ERROR = 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
// Spreadsheet columns A to F, in the order the Worker reads them.
const COLUMNS = ['รหัสพนักงาน', 'คำนำหน้าชื่อ', 'ชื่อ', 'สกุล', 'แผนก', 'เลขที่บัตรประชาชน']

const stage = ref('idle') // idle | checking | preview | saving | done
const errorMessage = ref('')
const fileError = ref('')
const selectedFile = ref(null)
const parsedRows = ref(null)
const preview = ref(null)
const result = ref(null)
const decisions = ref({})

const summary = computed(() => preview.value?.summary ?? null)
const choices = computed(() => preview.value?.choices ?? [])
const uploaded = computed(() => selectedFile.value?.name ?? '')

function reset() {
  stage.value = 'idle'
  preview.value = null
  result.value = null
  decisions.value = {}
  errorMessage.value = ''
  fileError.value = ''
  selectedFile.value = null
  parsedRows.value = null
}

async function postJson(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok && data.ok === true, data }
}

/** Reads the first worksheet in the browser; returns { rows } or { error }. */
async function readRows(file) {
  const lower = file.name.toLowerCase()
  const isXlsx = lower.endsWith('.xlsx')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  if (!isXlsx) {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '')
    } catch {
      return { error: 'ไฟล์ .csv ต้องเป็นข้อความ UTF-8' }
    }
    if (text.includes('\u0000')) return { error: 'ไฟล์ .csv ต้องเป็นข้อความ UTF-8' }
  }

  const XLSX = await import('xlsx')
  let workbook
  try {
    workbook = isXlsx
      ? XLSX.read(bytes, { type: 'array', cellDates: false })
      : XLSX.read(text, { type: 'string', cellDates: false })
  } catch {
    return { error: isXlsx ? 'ไฟล์ .xlsx ต้องเป็นไฟล์ Excel ที่ถูกต้อง' : 'ไฟล์ .csv ต้องเป็นข้อความ UTF-8' }
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) return { rows: [] }

  const grid = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    range: 0,
    raw: false,
    defval: '',
    blankrows: true,
  })
  const rows = []
  grid.forEach((cells, index) => {
    const values = cells.map((value) => String(value ?? ''))
    if (values.every((value) => value.trim() === '')) return
    rows.push({ rowNumber: index + 1, cells: values })
  })
  return { rows }
}

async function onFileChange(event) {
  const file = event.target.files?.[0]
  if (!file) return
  // Cleared so picking the same file again (after an error or a reset) fires change.
  event.target.value = ''
  errorMessage.value = ''
  fileError.value = ''
  preview.value = null
  result.value = null
  decisions.value = {}

  const lower = file.name.toLowerCase()
  if (file.size > MAX_FILE_BYTES) {
    fileError.value = 'ไฟล์ใหญ่เกิน 2 MB'
    selectedFile.value = null
    return
  }
  if (lower.endsWith('.xlsm')) {
    fileError.value = 'ไม่รับไฟล์ .xlsm'
    selectedFile.value = null
    return
  }
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
    fileError.value = 'รับเฉพาะไฟล์ .xlsx หรือ .csv'
    selectedFile.value = null
    return
  }

  stage.value = 'checking'
  const read = await readRows(file)
  if (read.error) {
    stage.value = 'idle'
    fileError.value = read.error
    selectedFile.value = null
    return
  }
  if (read.rows.length > MAX_DATA_ROWS + 1) {
    stage.value = 'idle'
    fileError.value = `จำนวนแถวเกิน ${MAX_DATA_ROWS} แถวต่อครั้ง`
    selectedFile.value = null
    return
  }

  selectedFile.value = file
  parsedRows.value = read.rows
  try {
    const { ok, data } = await postJson('/api/hr/employees/import/preview', {
      fileName: file.name,
      rows: read.rows,
    })
    if (!ok) {
      stage.value = 'idle'
      errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return
    }
    preview.value = data
    const initial = {}
    for (const choice of data.choices ?? []) initial[choice.row] = 'keep'
    decisions.value = initial
    stage.value = 'preview'
  } catch {
    stage.value = 'idle'
    errorMessage.value = LOAD_ERROR
  }
}

async function confirmImport() {
  if (stage.value === 'saving' || !selectedFile.value || !parsedRows.value) return
  stage.value = 'saving'
  errorMessage.value = ''
  try {
    const { ok, data } = await postJson('/api/hr/employees/import/confirm', {
      fileName: selectedFile.value.name,
      rows: parsedRows.value,
      choices: Object.entries(decisions.value).map(([row, decision]) => ({ row: Number(row), decision })),
    })
    if (!ok) {
      stage.value = 'preview'
      errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
      return
    }
    result.value = data
    stage.value = 'done'
  } catch {
    stage.value = 'preview'
    errorMessage.value = SAVE_ERROR
  }
}

function restart() {
  reset()
}

const choiceLabel = (value) => (value === 'file' ? 'ใช้ค่าจากไฟล์' : 'คงค่าเดิม')
</script>

<template>

    <main class="content paper-page">
      <div class="page-head">
        <span class="head-mark material-symbols-outlined" aria-hidden="true">upload_file</span>
        <div class="head-copy">
          <h1 class="form-title">นำเข้าข้อมูลพนักงาน</h1>
          <p class="page-sub">
            อัปโหลดไฟล์ .xlsx หรือ .csv เพื่อเพิ่มรายชื่อพนักงานเข้าสู่ระบบ
            ใช้หน้านี้ได้ทั้งการนำเข้าครั้งแรกและครั้งถัดไป
          </p>
        </div>
        <a class="form-btn template-link" href="/api/hr/employees/import/template">
          <span class="material-symbols-outlined" aria-hidden="true">download</span>
          ดาวน์โหลดเทมเพลต .xlsx
        </a>
      </div>

      <p v-if="errorMessage" class="form-alert" role="alert">
        {{ errorMessage }}
      </p>
      <p v-if="fileError" class="form-alert alert-warn" role="status">
        {{ fileError }}
      </p>

      <section class="card">
        <h2 class="card-title">1. เลือกไฟล์</h2>
        <p id="columns-label" class="note">หัวคอลัมน์ต้องเรียงตามลำดับนี้</p>
        <ol class="columns" aria-labelledby="columns-label">
          <li v-for="(name, index) in COLUMNS" :key="name" class="column">
            <span class="column-letter" aria-hidden="true">{{ 'ABCDEF'[index] }}</span>
            <span class="column-name">{{ name }}</span>
          </li>
        </ol>
        <ul class="limits">
          <li>ขนาดไม่เกิน 2 MB</li>
          <li>ไม่เกิน 500 แถวข้อมูล</li>
          <li>ไม่รับไฟล์ .xlsm หรือไฟล์ที่มี macro</li>
        </ul>

        <div class="file-row">
          <label class="form-btn form-btn--primary file-pick">
            <input
              type="file"
              accept=".xlsx,.csv"
              :disabled="stage === 'checking' || stage === 'saving'"
              @change="onFileChange"
            />
            <span class="material-symbols-outlined" aria-hidden="true">upload_file</span>
            <span>เลือกไฟล์</span>
          </label>
          <span v-if="uploaded" class="file-name">{{ uploaded }}</span>
        </div>

        <p class="note" role="status">{{ stage === 'checking' ? 'กำลังตรวจไฟล์…' : '' }}</p>
      </section>

      <section v-if="preview && summary" class="card">
        <h2 class="card-title">2. ตัวอย่างผลตรวจ</h2>

        <div class="stats">
          <div class="stat"><span class="stat-value">{{ summary.added }}</span><span class="stat-label">เพิ่มใหม่</span></div>
          <div class="stat"><span class="stat-value">{{ summary.updated }}</span><span class="stat-label">อัปเดต</span></div>
          <div class="stat"><span class="stat-value">{{ summary.needsChoice }}</span><span class="stat-label">ต้องให้เลือก</span></div>
          <div class="stat"><span class="stat-value">{{ summary.skipped }}</span><span class="stat-label">ข้าม</span></div>
          <div class="stat"><span class="stat-value">{{ summary.rejected }}</span><span class="stat-label">ปฏิเสธ</span></div>
        </div>

        <p v-if="summary.needsChoice > 0" class="form-alert alert-warn" role="status">
          มี {{ summary.needsChoice }} แถวที่รหัสพนักงานมีอยู่แล้วแต่เลขบัตรไม่ตรงกัน
          กรุณาเลือกทีละแถวว่าใช้ค่าจากไฟล์หรือคงค่าเดิม (ค่าเริ่มต้นคือคงค่าเดิม)
        </p>

        <div v-if="choices.length" class="group">
          <h3 class="group-title">แถวที่ต้องเลือก</h3>
          <div v-for="choice in choices" :key="choice.row" class="choice-row">
            <div class="choice-info">
              <div class="choice-main">แถว {{ choice.row }} · {{ choice.employeeCode }} · {{ choice.name }}</div>
              <div class="choice-sub">
                แผนก {{ choice.departmentName }} · เลขบัตรในไฟล์ {{ choice.fileIdMasked || '—' }}
                · เลขบัตรเดิม {{ choice.storedIdMasked || 'ไม่พร้อมแสดง' }}
              </div>
            </div>
            <div class="choice-actions" role="radiogroup" :aria-label="`แถว ${choice.row} ${choice.name}`">
              <label class="radio">
                <input :name="`choice-${choice.row}`" v-model="decisions[choice.row]" type="radio" :value="'keep'" />
                <span>คงค่าเดิม</span>
              </label>
              <label class="radio">
                <input :name="`choice-${choice.row}`" v-model="decisions[choice.row]" type="radio" :value="'file'" />
                <span>ใช้ค่าจากไฟล์</span>
              </label>
            </div>
          </div>
        </div>

        <div v-if="preview.adjustments?.length" class="group">
          <h3 class="group-title">ค่าที่ถูกปรับให้ตรงกับรายการในระบบ</h3>
          <ul class="plain-list">
            <li v-for="(item, index) in preview.adjustments" :key="index">
              แถว {{ item.row }} · {{ item.employeeCode }} · {{ item.field }}: จาก “{{ item.from }}” เป็น “{{ item.to }}”
            </li>
          </ul>
        </div>

        <div v-if="preview.skipped?.length" class="group">
          <h3 class="group-title">แถวที่ถูกข้าม ({{ preview.skipped.length }})</h3>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>แถว</th><th>รหัสพนักงาน</th><th>ชื่อ-สกุล</th><th>เหตุผล</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in preview.skipped" :key="`${item.row}-${item.employeeCode}`">
                  <td>{{ item.row }}</td>
                  <td>{{ item.employeeCode || '—' }}</td>
                  <td>{{ item.name || '—' }}</td>
                  <td>{{ item.reason }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="preview.added?.length" class="group">
          <h3 class="group-title">จะเพิ่ม {{ preview.added.length }} คน</h3>
          <ul class="plain-list">
            <li v-for="item in preview.added" :key="`add-${item.row}`">
              แถว {{ item.row }} · {{ item.employeeCode }} · {{ item.name }} · {{ item.departmentName }}
            </li>
          </ul>
        </div>

        <div v-if="preview.updated?.length" class="group">
          <h3 class="group-title">จะอัปเดต {{ preview.updated.length }} คน</h3>
          <ul class="plain-list">
            <li v-for="item in preview.updated" :key="`upd-${item.row}`">
              แถว {{ item.row }} · {{ item.employeeCode }} · {{ item.name }} · {{ item.departmentName }}
            </li>
          </ul>
        </div>

        <p class="note">
          การตั้งค่าที่ใช้ตรวจไฟล์: ขนาดสูงสุด {{ Math.round(preview.settings.maxFileBytes / 1024 / 1024) }} MB ·
          สูงสุด {{ preview.settings.maxRows }} แถว ·
          ความยาวสูงสุด รหัส {{ preview.settings.maxLengths.employeeCode }},
          คำนำหน้า {{ preview.settings.maxLengths.prefix }},
          ชื่อ/สกุล {{ preview.settings.maxLengths.firstName }} / {{ preview.settings.maxLengths.lastName }},
          แผนก {{ preview.settings.maxLengths.department }} ตัวอักษร
        </p>

        <div class="actions">
          <button
            type="button"
            class="form-btn form-btn--primary"
            :disabled="stage === 'saving'"
            @click="confirmImport"
          >
            {{ stage === 'saving' ? 'กำลังบันทึก…' : 'ยืนยันการบันทึก' }}
          </button>
          <button type="button" class="form-btn" :disabled="stage === 'saving'" @click="restart">
            เลือกไฟล์ใหม่
          </button>
        </div>
      </section>

      <section v-if="result && result.summary" class="card">
        <h2 class="card-title">3. บันทึกเรียบร้อย</h2>
        <ul class="plain-list">
          <li>เพิ่มใหม่ {{ result.summary.added }} คน</li>
          <li>อัปเดต {{ result.summary.updated }} คน</li>
          <li>คงค่าเดิม {{ result.summary.keptExisting }} แถว</li>
          <li>ข้าม {{ result.summary.skipped }} แถว</li>
          <li>เติมข้อมูลเลขบัตรให้บัญชีเดิม {{ result.summary.credentialsFilled || 0 }} คน</li>
          <li>ปฏิเสธ {{ result.summary.rejected || 0 }} แถว</li>
        </ul>

        <div v-if="result.rejected?.length" class="group">
          <h3 class="group-title">แถวที่ถูกปฏิเสธ (เลขบัตรซ้ำกับพนักงานคนอื่น)</h3>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>แถว</th><th>รหัสพนักงาน</th><th>ชื่อ-สกุล</th><th>เหตุผล</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in result.rejected" :key="`rej-${item.row}`">
                  <td>{{ item.row }}</td>
                  <td>{{ item.employeeCode || '—' }}</td>
                  <td>{{ item.name || '—' }}</td>
                  <td>{{ item.reason }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="result.skipped?.length" class="group">
          <h3 class="group-title">แถวที่ไม่ได้บันทึก</h3>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>แถว</th><th>รหัสพนักงาน</th><th>ชื่อ-สกุล</th><th>เหตุผล</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in result.skipped" :key="`res-${item.row}-${item.employeeCode}`">
                  <td>{{ item.row }}</td>
                  <td>{{ item.employeeCode || '—' }}</td>
                  <td>{{ item.name || '—' }}</td>
                  <td>{{ item.reason }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="actions">
          <button type="button" class="form-btn form-btn--primary" @click="restart">นำเข้าไฟล์อื่น</button>
          <RouterLink to="/hr/employees/import" class="form-btn">กลับไปหน้าเริ่มต้น</RouterLink>
        </div>
      </section>
    </main>
</template>

<style scoped>
.content {
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 0 64px;
}

.page-head {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}

.head-mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--ink);
  color: var(--on-ink);
  font-size: 28px;
}

.head-copy {
  flex: 1 1 320px;
  min-width: 0;
}

.page-sub {
  max-width: 62ch;
  margin: 8px 0 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.template-link {
  min-height: 48px;
}

.file-pick {
  min-height: 48px;
}

.template-link .material-symbols-outlined,
.file-pick .material-symbols-outlined {
  font-size: 20px;
}

.card {
  margin-bottom: 16px;
  padding: 20px;
  border-radius: 20px;
}

.card-title {
  margin: 0 0 12px;
  font: 600 18px/1.4 'Prompt', sans-serif;
  color: var(--ink);
}

.note {
  margin: 8px 0;
  font-size: 14px;
  line-height: 1.7;
  color: var(--ink-muted);
}

/* The header row of the spreadsheet the person is about to upload. */
.columns {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 1px;
  margin: 0;
  padding: 1px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--edge);
  list-style: none;
}

.column {
  display: flex;
  flex-direction: column;
  background: var(--paper-raised);
  text-align: center;
}

.column-letter {
  padding: 4px 12px;
  background: var(--scene);
  color: var(--ink);
  font: 600 13px/1.5 'IBM Plex Sans', sans-serif;
}

.column-name {
  padding: 10px 12px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.limits {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 28px;
  margin: 12px 0 0;
  padding-left: 18px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--ink-muted);
}

.file-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
}

.file-pick {
  position: relative;
}

/* Invisible but still focusable: display: none took it out of the tab order. */
.file-pick input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.file-pick:has(input:focus-visible) {
  outline: var(--motion-focus-width) solid var(--motion-focus);
  outline-offset: var(--motion-focus-offset);
}

.file-pick:has(input:disabled) {
  border-color: transparent;
  background: #ddd5d2;
  color: var(--ink-muted);
  cursor: progress;
}

/* A label is never :disabled, so the shared hover has to be undone here. */
@media (hover: hover) and (pointer: fine) {
  .file-pick.form-btn--primary:has(input:disabled):hover {
    background: #ddd5d2;
    color: var(--ink-muted);
  }
}

.file-name {
  font-size: 15px;
  color: var(--ink);
  word-break: break-all;
}

.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.stat {
  display: grid;
  gap: 2px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.stat-value {
  font: 600 26px/1.2 'IBM Plex Sans', sans-serif;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.stat-label {
  font-size: 14px;
  color: var(--ink-muted);
}

.group {
  margin: 20px 0;
}

.group-title {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.plain-list {
  margin: 0;
  padding-left: 20px;
  font-size: 15px;
  line-height: 1.8;
  color: var(--ink-body);
}

.table-wrap {
  overflow-x: auto;
  border-radius: 14px;
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.table th,
.table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  color: var(--ink);
  text-align: left;
  vertical-align: top;
}

.table th {
  background: var(--ink);
  color: var(--on-ink);
  font-weight: 600;
  white-space: nowrap;
}

.choice-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--paper-raised);
}

.choice-main {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.choice-sub {
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink-muted);
}

.choice-actions,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.actions {
  margin-top: 20px;
}

.radio {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  font-size: 15px;
  color: var(--ink);
  cursor: pointer;
}

.radio input {
  width: 20px;
  height: 20px;
  accent-color: var(--ink);
}

@media (max-width: 900px) {
  .columns {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .head-copy {
    flex-basis: 200px;
  }

  .template-link,
  .file-pick,
  .actions .form-btn {
    width: 100%;
  }
}

@media (max-width: 480px) {
  .columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
