<script setup>
import { computed, nextTick, ref } from 'vue'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const BATCH_ROWS = 500
const LOAD_ERROR = 'ไม่สามารถตรวจไฟล์ได้ กรุณาลองใหม่'
const SAVE_ERROR = 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
const HEADERS = [
  'ประเภทการประชุม',
  'วันที่ประชุม',
  'เวลา',
  'สถานที่',
  'ชื่อพนักงาน',
  'สถานะ',
  'กะที่ลา',
  'แผนก',
  'ระดับ',
  'รหัสการประชุม',
  'ตรวจสอบ',
  'เหตุผล',
]

// Mirrors the Worker's matching rule: exact full name first, then the name with
// its leading prefix removed. More than one match is never guessed.
const PREFIXES = ['นางสาว', 'เด็กหญิง', 'เด็กชาย', 'ด.ช.', 'ด.ญ.', 'นาย', 'นาง', 'Mr.', 'Mrs.', 'Ms.']

const stage = ref('idle') // idle | checking | preview | saving | done
const errorMessage = ref('')
const fileError = ref('')
const selectedFile = ref(null)
const fileInput = ref(null)
const preview = ref(null)
const result = ref(null)
const batchCount = ref(0)
const employees = ref([])
const employeeError = ref('')
const prepared = ref(null)

const summary = computed(() => preview.value?.summary ?? null)
const rounds = computed(() => preview.value?.rounds ?? [])

function reset() {
  stage.value = 'idle'
  preview.value = null
  result.value = null
  errorMessage.value = ''
  fileError.value = ''
  selectedFile.value = null
  batchCount.value = 0
  // The pressed button leaves with its panel.
  nextTick(() => fileInput.value?.focus())
}

function cellText(value) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) {
    const day = String(value.getUTCDate()).padStart(2, '0')
    const month = String(value.getUTCMonth() + 1).padStart(2, '0')
    return `${day}/${month}/${value.getUTCFullYear()}`
  }
  return String(value).replace(/\s+/g, ' ').trim()
}

/** Reads the first worksheet into rows plus their real Excel row numbers. */
async function readWorkbook(buffer) {
  // The parser is its own chunk: it is fetched when a file is chosen, not when
  // this page opens.
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false })
  const sheetName = workbook.SheetNames[0]
  const sheet = sheetName ? workbook.Sheets[sheetName] : null
  if (!sheet || !sheet['!ref']) return { error: 'ไม่พบข้อมูลในไฟล์' }

  const range = XLSX.utils.decode_range(sheet['!ref'])
  const lastColumn = Math.max(range.e.c, HEADERS.length - 1)
  const readRow = (rowIndex) => {
    const cells = []
    for (let column = 0; column <= lastColumn; column += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: column })]
      const text = cell ? cellText(cell.v) : ''
      cells.push(column === 2 ? toHhmm(text) : text)
    }
    return cells
  }

  const header = readRow(range.s.r)
  for (let index = 0; index < 7; index += 1) {
    if (header[index] !== HEADERS[index]) {
      return { error: 'หัวคอลัมน์ไม่ตรงกับเทมเพลต (ต้องมี A–G ครบตามลำดับ)' }
    }
  }

  const rows = []
  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const cells = readRow(rowIndex)
    if (!cells.some((value) => value !== '')) continue
    rows.push({ rowNumber: rowIndex + 1, cells })
  }
  if (rows.length === 0) return { error: 'ไม่พบแถวข้อมูลในไฟล์' }
  return { rows }
}

// Mirrors the Worker time reader: HH:mm, HH:mm:ss and the Excel day fraction
// (0.375) all become HH:mm. Anything else is left as typed so the Worker can
// refuse the row with its own reason.
function toHhmm(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text)
  if (clock) {
    const hour = Number(clock[1])
    const minute = Number(clock[2])
    const second = clock[3] === undefined ? 0 : Number(clock[3])
    if (hour <= 23 && minute <= 59 && second <= 59) {
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    }
    return text
  }
  const fraction = /^(?:0)?\.(\d+)$/.exec(text)
  if (fraction) {
    const minutes = Math.round(Number(`0.${fraction[1]}`) * 1440) % 1440
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  }
  return text
}

function batchOf(rows, index) {
  const slice = rows.slice(index * BATCH_ROWS, index * BATCH_ROWS + BATCH_ROWS)
  return {
    rows: slice.map((row) => row.cells),
    rowNumbers: slice.map((row) => row.rowNumber),
    employeeIds: slice.map((row) => row.employeeId),
    startRow: slice[0].rowNumber,
  }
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

async function checkFile(file) {
  if (!file) return 'ไม่พบไฟล์'
  if (file.size > MAX_FILE_BYTES) return 'ไฟล์ใหญ่เกิน 5 MB'
  if (!file.name.toLowerCase().endsWith('.xlsx')) return 'รับเฉพาะไฟล์ .xlsx'
  return ''
}

const normalizeName = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

function stripPrefix(name) {
  for (const prefix of PREFIXES) {
    if (name.startsWith(`${prefix} `)) return name.slice(prefix.length + 1).trim()
  }
  return name
}

async function loadEmployees() {
  if (employees.value.length > 0) return true
  employeeError.value = ''
  try {
    const response = await fetch('/api/meeting/backfill/employees', { credentials: 'same-origin' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || data.ok !== true) {
      employeeError.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
      return false
    }
    employees.value = data.employees ?? []
    if (employees.value.length === 0) {
      employeeError.value = 'ไม่พบรายชื่อพนักงานที่ใช้งานอยู่ในระบบ'
      return false
    }
    return true
  } catch {
    employeeError.value = LOAD_ERROR
    return false
  }
}

/** Returns { ok: true, id } or { ok: false, reason } for one name cell. */
function matchEmployee(rawName) {
  const name = normalizeName(rawName)
  if (name === '') return { ok: false, reason: 'ต้องระบุชื่อพนักงาน' }

  const exact = employees.value.filter((row) => normalizeName(row.full_name) === name)
  if (exact.length === 1) return { ok: true, id: exact[0].id }
  if (exact.length > 1) return { ok: false, reason: `ชื่อพนักงานตรงกับมากกว่า 1 คน (พบ: ${name})` }

  const wanted = stripPrefix(name)
  const loose = employees.value.filter((row) => stripPrefix(normalizeName(row.full_name)) === wanted)
  if (loose.length === 1) return { ok: true, id: loose[0].id }
  if (loose.length > 1) return { ok: false, reason: `ชื่อพนักงานตรงกับมากกว่า 1 คน (พบ: ${name})` }
  return { ok: false, reason: `ไม่พบชื่อพนักงานในระบบ (พบ: ${name})` }
}

function emptySummary() {
  return {
    dataRows: 0,
    rounds: 0,
    newRounds: 0,
    existingRounds: 0,
    writeRounds: 0,
    writeRows: 0,
    skipped: 0,
  }
}

function mergeRounds(store, incoming) {
  for (const round of incoming) {
    const current = store.get(round.key)
    if (!current) {
      store.set(round.key, JSON.parse(JSON.stringify(round)))
      continue
    }
    current.rows += round.rows
    current.fileRows += round.fileRows
    for (const key of ['attended', 'leave', 'not_attended', 'urgent_busy']) {
      current.statusCounts[key] += round.statusCounts[key]
    }
    current.shiftCounts['กะ A'] += round.shiftCounts['กะ A']
    current.shiftCounts['กะ B'] += round.shiftCounts['กะ B']
    current.times = [...new Set([...(current.times ?? []), ...(round.times ?? [])])].sort()
    if (round.mode === 'existing') current.mode = 'existing'
  }
}

async function onFileChange(event) {
  const file = event.target.files?.[0]
  // Cleared so choosing the same corrected file again still fires a change.
  event.target.value = ''
  if (!file) return
  errorMessage.value = ''
  fileError.value = ''
  preview.value = null
  result.value = null

  const problem = await checkFile(file)
  if (problem) {
    fileError.value = problem
    selectedFile.value = null
    return
  }

  selectedFile.value = file
  stage.value = 'checking'

  try {
    const workbook = await readWorkbook(await file.arrayBuffer())
    if (workbook.error) {
      stage.value = 'idle'
      fileError.value = workbook.error
      return
    }
    if (workbook.rows.length > 5000) {
      stage.value = 'idle'
      fileError.value = 'ไฟล์มีข้อมูลเกิน 5,000 แถว กรุณาแบ่งไฟล์'
      return
    }

    if (!(await loadEmployees())) {
      stage.value = 'idle'
      errorMessage.value = employeeError.value
      return
    }

    const matched = []
    const unmatched = []
    for (const row of workbook.rows) {
      const result = matchEmployee(row.cells[4])
      if (!result.ok) {
        unmatched.push({ row: row.rowNumber, typeName: row.cells[0] ?? '', dateIso: '', name: row.cells[4] ?? '', reason: result.reason })
        continue
      }
      matched.push({ ...row, employeeId: result.id })
    }

    if (matched.length === 0) {
      stage.value = 'idle'
      errorMessage.value = 'ไม่มีแถวที่จับคู่ชื่อพนักงานในระบบได้'
      return
    }

    prepared.value = { matched, unmatched }
    const total = Math.ceil(matched.length / BATCH_ROWS)
    batchCount.value = total
    const merged = new Map()
    const skipped = [...unmatched]
    const totals = emptySummary()
    totals.skipped = unmatched.length

    for (let index = 0; index < total; index += 1) {
      const batch = batchOf(matched, index)
      const { ok, data } = await postJson('/api/meeting/backfill/preview-batch', {
        fileName: file.name,
        startRow: batch.startRow,
        rowNumbers: batch.rowNumbers,
        rows: batch.rows,
        employeeIds: batch.employeeIds,
      })
      if (!ok) {
        stage.value = 'idle'
        errorMessage.value = typeof data.message === 'string' ? data.message : LOAD_ERROR
        return
      }
      for (const key of Object.keys(totals)) totals[key] += Number(data.summary?.[key] ?? 0)
      mergeRounds(merged, data.rounds ?? [])
      for (const item of data.skipped ?? []) {
        if (skipped.length < 500) skipped.push(item)
      }
    }

    totals.rounds = merged.size
    totals.dataRows = workbook.rows.length
    totals.skipped += Math.max(0, skipped.length - unmatched.length)
    preview.value = {
      fileName: file.name,
      summary: totals,
      rounds: [...merged.values()].sort((a, b) => (a.dateIso === b.dateIso ? a.typeCode.localeCompare(b.typeCode) : a.dateIso.localeCompare(b.dateIso))),
      skipped,
    }
    stage.value = 'preview'
  } catch {
    stage.value = 'idle'
    errorMessage.value = LOAD_ERROR
  }
}

async function confirmImport() {
  if (stage.value === 'saving' || !selectedFile.value || !preview.value || !prepared.value) return
  stage.value = 'saving'
  errorMessage.value = ''

  try {
    const { matched, unmatched } = prepared.value
    const total = Math.ceil(matched.length / BATCH_ROWS)
    const aggregate = {
      sessionsCreated: 0,
      sessionsReused: 0,
      attendanceWritten: 0,
      conflictsSkipped: 0,
      skipped: unmatched.length,
      skippedRows: [...unmatched],
    }

    for (let index = 0; index < total; index += 1) {
      const batch = batchOf(matched, index)
      const last = index === total - 1
      const { ok, data } = await postJson('/api/meeting/backfill/confirm-batch', {
        fileName: selectedFile.value.name,
        startRow: batch.startRow,
        rowNumbers: batch.rowNumbers,
        rows: batch.rows,
        employeeIds: batch.employeeIds,
        final: last,
        totals: last
          ? {
              rounds: preview.value.summary.writeRounds,
              sessionsCreated: preview.value.summary.newRounds,
              sessionsReused: preview.value.summary.existingRounds,
              attendance: preview.value.summary.writeRows,
              skipped: preview.value.summary.skipped,
              conflictsSkipped: 0,
            }
          : undefined,
      })
      if (!ok) {
        stage.value = 'preview'
        errorMessage.value = typeof data.message === 'string' ? data.message : SAVE_ERROR
        return
      }
      aggregate.sessionsCreated += data.summary?.sessionsCreated ?? 0
      aggregate.sessionsReused += data.summary?.sessionsReused ?? 0
      aggregate.attendanceWritten += data.summary?.attendanceWritten ?? 0
      aggregate.conflictsSkipped += data.summary?.conflictsSkipped ?? 0
      aggregate.skipped += data.summary?.skipped ?? 0
      for (const item of data.summary?.skippedRows ?? []) {
        if (aggregate.skippedRows.length < 500) aggregate.skippedRows.push(item)
      }
    }

    result.value = { summary: aggregate }
    stage.value = 'done'
  } catch {
    stage.value = 'preview'
    errorMessage.value = SAVE_ERROR
  }
}

const modeLabel = (mode) => ({ new: 'รอบใหม่', existing: 'ใช้รอบเดิม' })[mode] ?? mode
</script>

<template>
      <main class="content paper-page">
        <div class="page-head">
          <span class="head-mark material-symbols-outlined" aria-hidden="true">history</span>
          <div class="head-copy">
            <h1 class="form-title">นำเข้าข้อมูลย้อนหลัง</h1>
            <p class="page-sub">
              อัปโหลดไฟล์ .xlsx ตามเทมเพลตเพื่อบันทึกการเข้าร่วมประชุมย้อนหลัง
              เบราว์เซอร์อ่านไฟล์และส่งให้เซิร์ฟเวอร์ตรวจทีละ 500 แถว
            </p>
          </div>
          <a class="form-btn template-link" href="/api/meeting/backfill/template">
            <span class="material-symbols-outlined" aria-hidden="true">download</span>
            ดาวน์โหลดเทมเพลต .xlsx
          </a>
        </div>

        <p v-if="errorMessage && stage !== 'preview'" class="form-alert" role="alert">{{ errorMessage }}</p>

        <section class="card">
          <h2 class="card-title">1. เลือกไฟล์</h2>
          <p class="note">
            หัวคอลัมน์ A–L ตามเทมเพลต: ประเภทการประชุม, วันที่ประชุม, เวลา, สถานที่, ชื่อพนักงาน, สถานะ,
            กะที่ลา, แผนก, ระดับ, รหัสการประชุม, ตรวจสอบ, เหตุผล · ไม่เกิน 5 MB · ไม่เกิน 5,000 แถว ·
            รับเฉพาะ .xlsx
          </p>

          <div class="file-row">
            <label class="form-btn form-btn--primary file-pick">
              <input
                ref="fileInput"
                type="file"
                accept=".xlsx"
                :disabled="stage === 'checking' || stage === 'saving'"
                @change="onFileChange"
              />
              <span class="material-symbols-outlined" aria-hidden="true">upload_file</span>
              <span>เลือกไฟล์</span>
            </label>
            <span v-if="selectedFile" class="file-name">{{ selectedFile.name }}</span>
          </div>

          <p v-if="fileError" class="form-error" role="alert">{{ fileError }}</p>
          <p class="note" role="status">
            {{ stage !== 'checking' ? '' : batchCount > 1 ? `กำลังตรวจไฟล์… (ส่งตรวจ ${batchCount} ชุด ชุดละไม่เกิน 500 แถว)` : 'กำลังตรวจไฟล์…' }}
          </p>
        </section>

        <section v-if="preview && summary" class="card">
          <h2 class="card-title">2. ตัวอย่างผลตรวจ</h2>

          <div class="stats">
            <div class="stat"><span class="stat-value">{{ summary.dataRows }}</span><span class="stat-label">แถวในไฟล์</span></div>
            <div class="stat"><span class="stat-value">{{ summary.rounds }}</span><span class="stat-label">รอบ</span></div>
            <div class="stat"><span class="stat-value">{{ summary.newRounds }}</span><span class="stat-label">รอบใหม่</span></div>
            <div class="stat"><span class="stat-value">{{ summary.existingRounds }}</span><span class="stat-label">รอบที่มีอยู่แล้ว</span></div>
            <div class="stat"><span class="stat-value">{{ summary.writeRows }}</span><span class="stat-label">แถวที่จะบันทึก</span></div>
            <div class="stat"><span class="stat-value">{{ summary.skipped }}</span><span class="stat-label">แถวที่ข้าม</span></div>
          </div>

          <div class="group">
            <h3 class="group-title">รอบทั้งหมด ({{ rounds.length }})</h3>
            <div class="table-wrap">
              <table class="table table-dense">
                <thead>
                  <tr>
                    <th>วันที่</th><th>ประเภท</th><th>เวลาในไฟล์</th>
                    <th>เข้าร่วม</th><th>ลา (A/B)</th><th>ไม่เข้าร่วม</th><th>ติดงานด่วน</th><th>สถานะรอบ</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="round in rounds" :key="round.key">
                    <td>{{ round.dateIso }}</td>
                    <td>{{ round.typeName }}</td>
                    <td>{{ round.times?.length ? round.times.join(', ') : '—' }}</td>
                    <td>{{ round.statusCounts.attended }}</td>
                    <td>{{ round.statusCounts.leave }} ({{ round.shiftCounts['กะ A'] }}/{{ round.shiftCounts['กะ B'] }})</td>
                    <td>{{ round.statusCounts.not_attended }}</td>
                    <td>{{ round.statusCounts.urgent_busy }}</td>
                    <td><span class="badge" :class="`badge-${round.mode}`">{{ modeLabel(round.mode) }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div v-if="preview.skipped?.length" class="group">
            <h3 class="group-title">แถวที่ถูกข้าม ({{ summary.skipped }})</h3>
            <div class="table-wrap">
              <table class="table table-dense">
                <thead>
                  <tr><th>แถว</th><th>ประเภท</th><th>วันที่</th><th>ชื่อ</th><th>เหตุผล</th></tr>
                </thead>
                <tbody>
                  <tr v-for="item in preview.skipped" :key="`${item.row}-${item.reason}`">
                    <td>{{ item.row }}</td>
                    <td>{{ item.typeName || '—' }}</td>
                    <td>{{ item.dateIso || '—' }}</td>
                    <td>{{ item.name || '—' }}</td>
                    <td>{{ item.reason }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <p v-if="errorMessage" class="form-alert" role="alert">{{ errorMessage }}</p>
          <div v-if="stage !== 'done'" class="actions">
            <button
              type="button"
              class="form-btn form-btn--primary"
              :disabled="stage === 'saving'"
              @click="confirmImport"
            >
              {{ stage === 'saving' ? 'กำลังบันทึก…' : 'ยืนยันการบันทึก' }}
            </button>
            <button type="button" class="form-btn" :disabled="stage === 'saving'" @click="reset">เลือกไฟล์ใหม่</button>
          </div>
        </section>

        <section v-if="result && result.summary" class="card">
          <h2 class="card-title">3. บันทึกเรียบร้อย</h2>
          <ul class="plain-list">
            <li>สร้างรอบใหม่ {{ result.summary.sessionsCreated }} รอบ</li>
            <li>ใช้รอบเดิม {{ result.summary.sessionsReused }} รอบ</li>
            <li>บันทึกสถานะ {{ result.summary.attendanceWritten }} แถว</li>
            <li>ข้ามแถว {{ result.summary.skipped }} แถว</li>
          </ul>

          <div v-if="result.summary.skippedRows?.length" class="group">
            <h3 class="group-title">แถวที่ไม่ได้บันทึก</h3>
            <div class="table-wrap">
              <table class="table table-dense">
                <thead>
                  <tr><th>แถว</th><th>ประเภท</th><th>วันที่</th><th>ชื่อ</th><th>เหตุผล</th></tr>
                </thead>
                <tbody>
                  <tr v-for="item in result.summary.skippedRows" :key="`${item.row}-${item.reason}`">
                    <td>{{ item.row }}</td>
                    <td>{{ item.typeName || '—' }}</td>
                    <td>{{ item.dateIso || '—' }}</td>
                    <td>{{ item.name || '—' }}</td>
                    <td>{{ item.reason }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="actions">
            <button type="button" class="form-btn form-btn--primary" @click="reset">นำเข้าไฟล์อื่น</button>
            <RouterLink to="/meeting/controller/backfill" class="form-btn">ดูข้อมูลย้อนหลัง</RouterLink>
          </div>
        </section>
      </main>
</template>

<style scoped>
.content {
  max-width: 1120px;
  margin: 0 auto;
  padding: 12px 0 64px;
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

.badge {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.badge-new { background: #e6f4ec; color: #1c6b3f; }
.badge-existing { background: #f1f1f1; color: #5f5f5f; }

.table-dense {
  min-width: 640px;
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

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.actions {
  margin-top: 20px;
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
</style>
