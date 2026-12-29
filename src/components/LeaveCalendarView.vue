<script setup>
import AppLoader from './AppLoader.vue'
// The calendar itself. It is layout-free on purpose: LeaveCalendarPage puts it
// inside the shared app layout (employee/approver or the HR shell).
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import FullCalendar from '@fullcalendar/vue3'
import dayGridPlugin from '@fullcalendar/daygrid'
import thLocale from '@fullcalendar/core/locales/th'

import { formatThaiDate, formatThaiDateRange } from '../lib/thai-date.js'
import {
  NARROW_VIEW_WIDTH,
  addIsoDays,
  calendarTitle,
  eventColors,
  eventTitle,
  initialCalendarView,
  rangeFromView,
  statusLabel,
  toExclusiveEnd,
} from '../lib/leave-calendar.js'
import {
  VIEW_BREAKPOINT,
  VIEW_CALENDAR,
  VIEW_LIST,
  buildLeaveList,
  initialLeaveView,
  storeLeaveView,
} from '../lib/leave-calendar-view.js'
import {
  DAY_PANEL_EMPTY,
  buildDayRows,
  dayCountLabel,
  formatThaiDayHeading,
  groupDayRows,
  toDetailRequest,
} from '../lib/leave-day.js'
import {
  MOBILE_CALENDAR_BREAKPOINT,
  SHORT_THAI_WEEKDAYS,
  dayAriaLabel,
  dayIndicator,
  dayStatusCountsByDate,
} from '../lib/leave-calendar-mobile.js'
import LeaveRequestDetail from './LeaveRequestDetail.vue'
import SheetDialog from './SheetDialog.vue'
import { getCached } from '../lib/data-cache.js'
import {
  DATA_KEYS,
  PAGE_TTL_MS,
  SHARED_TTL_MS,
  dataKey,
  errorTextOf,
  loadHrDepartments,
  loaders,
  requestJson,
} from '../lib/shared-data.js'

const props = defineProps({
  isHr: { type: Boolean, default: false },
})

const LOAD_ERROR = 'โหลดปฏิทินการลาไม่สำเร็จ กรุณาลองใหม่'
const EMPTY_DEPARTMENTS = 'โหลดรายชื่อแผนกไม่สำเร็จ'

const calendarRef = ref(null)
const loading = ref(false)
const errorMessage = ref('')
const departmentError = ref('')
const events = ref([])
// The raw responses: one array feeds the grid and the grouped list, so the two
// views can never disagree about what is visible.
const leaveEvents = ref([])
const holidays = ref([])
const title = ref('ปฏิทินการลา')
const selected = ref(null)
const panelClose = ref(null)
const departmentId = ref(null)
const departments = ref([])
const width = ref(typeof window === 'undefined' ? 1024 : window.innerWidth)
const loadedRange = ref({ from: '', to: '' })
// The month the grid is showing (without its leading/trailing filler days).
const monthRange = ref({ from: '', to: '' })
// Approved people per Bangkok day, computed by the Worker from the same rows.
const dayCounts = ref({})
const dayPanel = ref(null)
const expandedRowId = ref('')

/** localStorage, or null when the browser refuses to hand it over. */
function localStore() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

const view = ref(initialLeaveView({ width: width.value, storage: localStore() }))
const isNarrow = computed(() => width.value < NARROW_VIEW_WIDTH)
const isPhone = computed(() => width.value < MOBILE_CALENDAR_BREAKPOINT)

const holidayDates = computed(
  () =>
    new Set(
      holidays.value
        .map((holiday) =>
          typeof holiday?.date === 'string' ? holiday.date.slice(0, 10) : ''
        )
        .filter(Boolean)
    )
)

const listGroups = computed(() =>
  buildLeaveList({ events: leaveEvents.value, holidays: holidays.value })
)

const rangeLabel = computed(() => {
  const { from, to } = monthRange.value
  if (!from || !to) return ''
  return formatThaiDateRange(from, to)
})

// The page title only carries the year; a phone has no other place that names the month.
const monthLabel = computed(() => {
  const { from } = monthRange.value
  if (!from) return ''
  return new Date(`${from}T00:00:00Z`).toLocaleDateString('th-TH-u-ca-buddhist', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
})

const groupedDayRows = computed(() => groupDayRows(dayPanel.value?.rows ?? []))

// Distinct approved and pending people per day, counted once per data load.
// Every cell, aria-label and the day panel read this Map instead of re-scanning
// the whole event list.
const statusCountsByDate = computed(() => dayStatusCountsByDate(leaveEvents.value))

function pendingCountOn(date) {
  return statusCountsByDate.value.get(date)?.pending ?? 0
}

// The month view is the only grid view, so the options object does not depend on
// the raw window width: a resize rebuilds them only when the phone breakpoint
// changes.
const options = computed(() => ({
  plugins: [dayGridPlugin],
  initialView: initialCalendarView(),
  locale: thLocale,
  firstDay: 0,
  height: 'auto',
  // The whole cell is the tap target; the day number must not navigate.
  navLinks: false,
  // Phones render one custom indicator per cell and no event elements at all:
  // no dots, no titles and no "+N" link can overflow a 360px cell.
  events: isPhone.value ? [] : events.value,
  dayMaxEvents: isPhone.value ? false : true,
  dayCellContent: isPhone.value ? renderPhoneDayCell : undefined,
  dayHeaderContent: isPhone.value ? renderPhoneWeekday : undefined,
  noEventsText: 'ไม่มีรายการลาในช่วงนี้',
  headerToolbar: isPhone.value ? false : { left: 'prev,next today', center: 'title', right: '' },
  buttonText: {
    today: 'วันนี้',
    prev: 'ก่อนหน้า',
    next: 'ถัดไป',
  },
  eventClick: (info) => {
    if (info.event.extendedProps?.kind === 'holiday') return
    openPanel(info.event)
  },
  eventDidMount: decorateEvent,
  dayCellDidMount: decorateDayCell,
  datesSet: onDatesSet,
}))

function toCalendarEvent(event) {
  return {
    id: `leave-${event.id}`,
    title: eventTitle(event),
    start: event.startDate,
    end: toExclusiveEnd(event.endDate),
    allDay: true,
    ...eventColors(event.status),
    extendedProps: { kind: 'leave', ...event },
  }
}

function toHolidayEvent(holiday) {
  const name = typeof holiday.name === 'string' && holiday.name.length > 0 ? holiday.name : ''
  return {
    id: `holiday-${holiday.date}`,
    title: `วันหยุด${name ? ` · ${name}` : ''}`,
    start: holiday.date,
    end: toExclusiveEnd(holiday.date),
    allDay: true,
    classNames: ['holiday-event'],
    backgroundColor: '#faf6f4',
    borderColor: '#8a8380',
    textColor: '#3d3937',
    extendedProps: { kind: 'holiday', date: holiday.date, name },
  }
}

// One cache entry per range and department, so moving back to a month just
// viewed paints from memory. Mutations clear the 'leave:calendar' prefix.
function calendarKey(range) {
  const department = props.isHr && departmentId.value ? departmentId.value : ''
  return `${DATA_KEYS.leaveCalendar}:${range.from}:${range.to}:${department}`
}

async function load(range) {
  if (!range) return
  loadedRange.value = range
  loading.value = true
  errorMessage.value = ''

  const params = new URLSearchParams({ from: range.from, to: range.to })
  if (props.isHr && departmentId.value) params.set('departmentId', departmentId.value)

  try {
    const [calendarData, holidayData] = await Promise.all([
      // The calendar read is cached for a minute per range; a failed read is
      // never stored, so the next visit asks again.
      getCached(
        calendarKey(range),
        () => requestJson(`/api/leave/calendar?${params.toString()}`),
        { ttlMs: PAGE_TTL_MS }
      ),
      // Holidays barely change: 30 minutes per range, shared with the leave form.
      getCached(
        dataKey.leaveHolidays(range.from, range.to),
        loaders.leaveHolidays(range.from, range.to),
        { ttlMs: SHARED_TTL_MS }
      ).catch(() => ({ holidays: [] })),
    ])

    leaveEvents.value = Array.isArray(calendarData.events) ? calendarData.events : []
    holidays.value = Array.isArray(holidayData?.holidays) ? holidayData.holidays : []
    dayCounts.value =
      calendarData?.dayCounts && typeof calendarData.dayCounts === 'object'
        ? calendarData.dayCounts
        : {}

    events.value = [
      ...leaveEvents.value.map(toCalendarEvent),
      ...holidays.value.map(toHolidayEvent),
    ]
    refreshGrid()
  } catch (error) {
    errorMessage.value = errorTextOf(error, LOAD_ERROR)
    events.value = []
    leaveEvents.value = []
    holidays.value = []
    dayCounts.value = {}
    refreshGrid()
  } finally {
    loading.value = false
  }
}

function onDatesSet(info) {
  const range = rangeFromView(info.startStr, info.endStr)
  const current = info.view?.currentStart ?? info.start
  const monthStart = current instanceof Date ? isoDayOf(current) : info.startStr
  title.value = calendarTitle(monthStart)

  const monthEnd = info.view?.currentEnd
  if (monthEnd instanceof Date) {
    monthRange.value = { from: monthStart, to: addIsoDays(isoDayOf(monthEnd), -1) }
  }

  if (!range) return
  if (loadedRange.value.from === range.from && loadedRange.value.to === range.to) return
  load(range)
}

let panelOpener = null

function openPanel(event) {
  panelOpener = document.activeElement
  selected.value = { ...event.extendedProps }
  nextTick(() => panelClose.value?.focus())
}

function closePanel() {
  selected.value = null
  if (panelOpener?.isConnected) panelOpener.focus()
  panelOpener = null
}

/** The day panel opens from the data already in memory: no list request. */
function openDayPanel(date, cell) {
  const key = String(date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return

  const rows = buildDayRows({ events: leaveEvents.value, date: key })
  const approved = Number(dayCounts.value[key] ?? 0)
  dayPanel.value = {
    date: key,
    rows,
    approved: Number.isFinite(approved) && approved > 0 ? approved : rows.length,
    pending: pendingCountOn(key),
    // The phone cell shows only a grey bar; the name belongs here.
    holiday: holidayNameOn(key),
  }
  expandedRowId.value = ''
  selectDayCell(cell)
}

/** SheetDialog sends Escape, the close button and the backdrop here. */
function closeDayPanel() {
  dayPanel.value = null
  expandedRowId.value = ''
  clearSelectedDay()
}

/** One expanded row at a time; it is the same detail the approvals page shows. */
function toggleRow(row) {
  if (!row?.id) return
  expandedRowId.value = expandedRowId.value === row.id ? '' : row.id
}

/** One controlled phone cell: date number, one status pill, holiday bar. */
function renderPhoneDayCell(arg) {
  if (typeof document === 'undefined') return undefined

  const date = isoDayOf(arg.date)
  // The approved count is the Worker's dayCounts, so the pill and the panel
  // show exactly what the server counted. Pending is a separate client count
  // over the visible events already in memory.
  const approved = Number(dayCounts.value[date] ?? 0)
  const pending = pendingCountOn(date)
  const indicator = dayIndicator({
    approved,
    pending,
    holiday: holidayDates.value.has(date),
  })

  const wrap = document.createElement('span')
  wrap.className = 'day-cell'

  const number = document.createElement('span')
  number.className = 'day-cell-number'
  number.textContent = date.slice(8, 10).replace(/^0/, '')
  wrap.appendChild(number)

  if (indicator.pill) {
    const pill = document.createElement('span')
    pill.className = `day-pill day-pill--${indicator.pill.tone}`
    pill.textContent = indicator.pill.text
    wrap.appendChild(pill)
  }
  if (indicator.holiday) {
    const bar = document.createElement('span')
    bar.className = 'day-holiday-bar'
    bar.setAttribute('aria-hidden', 'true')
    wrap.appendChild(bar)
  }

  return { domNodes: [wrap] }
}

/** Short Thai weekday labels (อา จ อ พ พฤ ศ ส) on phones. */
function renderPhoneWeekday(arg) {
  if (typeof document === 'undefined') return undefined
  const name = SHORT_THAI_WEEKDAYS[arg.date.getDay()] ?? ''
  return { domNodes: [document.createTextNode(name)] }
}

/** The cells read the month's refs directly, so redraw after the data lands. */
function refreshGrid() {
  nextTick(() => {
    const api = calendarRef.value?.getApi()
    api?.render()
    // Cells mount before the data lands, so their spoken counts are set again here.
    calendarRef.value?.$el?.querySelectorAll?.('.fc-daygrid-day[data-date]').forEach((cell) => {
      labelDayCell(cell, cell.dataset.date)
    })
  })
}

let selectedDayCell = null

/** The cell whose panel is open gets a subtle fill and a 2px outline. */
function selectDayCell(cell) {
  clearSelectedDay()
  selectedDayCell = cell ?? null
  selectedDayCell?.classList.add('is-selected-day')
}

function clearSelectedDay() {
  selectedDayCell?.classList.remove('is-selected-day')
  selectedDayCell = null
}

/** Events are real buttons: tabindex plus Enter/Space, with a focus ring. */
function decorateEvent(info) {
  const el = info.el
  const extended = info.event.extendedProps ?? {}
  el.setAttribute('tabindex', '0')
  el.setAttribute('role', 'button')

  const dates =
    extended.kind === 'leave'
      ? formatThaiDateRange(extended.startDate, extended.endDate)
      : ''
  el.setAttribute('aria-label', dates ? `${info.event.title} · ${dates}` : info.event.title)

  el.addEventListener('keydown', (keyEvent) => {
    if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return
    keyEvent.preventDefault()
    if (extended.kind === 'holiday') return
    openPanel(info.event)
  })
}

/** The holiday name for a YYYY-MM-DD day, or null when it is a working day. */
function holidayNameOn(date) {
  const found = holidays.value.find(
    (holiday) => typeof holiday?.date === 'string' && holiday.date.slice(0, 10) === date
  )
  if (!found) return null
  return typeof found.name === 'string' ? found.name : ''
}

function isoDayOf(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ''
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** Switching view only changes what is shown: the range and its data stay. */
function selectView(next) {
  if (next !== VIEW_CALENDAR && next !== VIEW_LIST) return
  view.value = next
  storeLeaveView(next, localStore())
  if (next === VIEW_CALENDAR) {
    // The grid was hidden, so it has to measure itself again.
    nextTick(() => {
      calendarRef.value?.getApi()?.updateSize()
    })
  }
}

/** One calendar instance owns the range, so the list navigates the same month. */
function moveRange(action) {
  const api = calendarRef.value?.getApi()
  if (!api) return
  api[action]()
}

/** Every day cell is a button: tap/click or Enter/Space opens the day panel. */
function labelDayCell(cell, date) {
  cell.setAttribute(
    'aria-label',
    dayAriaLabel(date, {
      approved: Number(dayCounts.value[date] ?? 0),
      pending: pendingCountOn(date),
    })
  )
}

function decorateDayCell(info) {
  const date = isoDayOf(info.date)
  if (!date) return

  const el = info.el
  // An event inside the cell opens its own panel; the cell must not answer too.
  const open = (event) => {
    if (event.target?.closest?.('.fc-event:not(.holiday-event)')) return
    openDayPanel(date, el)
  }
  el.setAttribute('tabindex', '0')
  el.setAttribute('role', 'button')
  labelDayCell(el, date)

  el.addEventListener('click', open)
  el.addEventListener('keydown', (keyEvent) => {
    if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return
    keyEvent.preventDefault()
    open(keyEvent)
  })
}

function reloadRange() {
  const api = calendarRef.value?.getApi()
  const current = api?.view
  if (!current) return
  const range = rangeFromView(isoDayOf(current.activeStart), isoDayOf(current.activeEnd))
  loadedRange.value = { from: '', to: '' }
  load(range)
}

async function loadDepartments() {
  if (!props.isHr) return
  departmentError.value = ''
  try {
    departments.value = await loadHrDepartments()
  } catch {
    departmentError.value = EMPTY_DEPARTMENTS
  }
}

// A resize can fire many times per second while a window is dragged. Wait for
// it to settle, then update only when the width really changed.
const RESIZE_DEBOUNCE_MS = 150
let resizeTimer = 0

function onResize() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    resizeTimer = 0
    const next = window.innerWidth
    if (next !== width.value) width.value = next
  }, RESIZE_DEBOUNCE_MS)
}

onMounted(() => {
  loadDepartments()
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  clearTimeout(resizeTimer)
  resizeTimer = 0
  window.removeEventListener('resize', onResize)
})
</script>

<template>
  <div class="calendar-view">
    <div class="head">
      <div>
        <h1 class="form-title">{{ title }}</h1>
        <p class="sub">
          {{
            props.isHr
              ? 'ใบลาที่อนุมัติแล้วและรออนุมัติของทุกแผนก'
              : 'ใบลาที่อนุมัติแล้วและรออนุมัติที่คุณมีสิทธิ์เห็น'
          }}
          <template v-if="view === VIEW_CALENDAR">· เลือกรายการเพื่อดูรายละเอียด</template>
        </p>
      </div>

      <label v-if="props.isHr" class="filter">
        <span class="form-label">แผนก</span>
        <select v-model="departmentId" class="form-control" @change="reloadRange">
          <option :value="null">ทุกแผนก</option>
          <option v-for="department in departments" :key="department.id" :value="department.id">
            {{ department.name }}
          </option>
        </select>
      </label>
    </div>

    <div class="view-switch" role="group" aria-label="รูปแบบการแสดงผลปฏิทินการลา">
      <button
        type="button"
        class="view-option"
        :class="{ 'is-selected': view === VIEW_CALENDAR }"
        :aria-pressed="view === VIEW_CALENDAR"
        @click="selectView(VIEW_CALENDAR)"
      >
        <span class="view-label">ปฏิทิน</span>
      </button>
      <button
        type="button"
        class="view-option"
        :class="{ 'is-selected': view === VIEW_LIST }"
        :aria-pressed="view === VIEW_LIST"
        @click="selectView(VIEW_LIST)"
      >
        <span class="view-label">รายการ</span>
      </button>
    </div>

    <p v-if="departmentError" class="warning">{{ departmentError }}</p>

    <v-alert v-if="errorMessage" type="error" variant="tonal" class="alert">
      {{ errorMessage }}
    </v-alert>

    <section
      v-show="view === VIEW_CALENDAR"
      class="calendar-card"
      :aria-busy="loading ? 'true' : 'false'"
    >
      <div v-if="isPhone" class="cal-toolbar" role="toolbar" aria-label="ปฏิทินการลา">
        <div class="cal-toolbar-nav">
          <button
            type="button"
            class="cal-toolbar-button"
            aria-label="เดือนก่อนหน้า"
            @click="moveRange('prev')"
          >
            <span class="material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>
          <button
            type="button"
            class="cal-toolbar-button"
            aria-label="เดือนถัดไป"
            @click="moveRange('next')"
          >
            <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
        </div>
        <h2 class="cal-toolbar-title" aria-live="polite">{{ monthLabel }}</h2>
        <button type="button" class="cal-toolbar-today" @click="moveRange('today')">
          วันนี้
        </button>
      </div>

      <div v-if="loading" class="calendar-loading"><AppLoader label="กำลังโหลด…" /></div>
      <FullCalendar ref="calendarRef" :options="options" />
      <p class="legend">
        <span class="legend-item"><span class="swatch swatch-approved" aria-hidden="true"></span>อนุมัติแล้ว</span>
        <span class="legend-item"><span class="swatch swatch-pending" aria-hidden="true"></span>รออนุมัติ</span>
        <span class="legend-item"><span class="swatch swatch-holiday" aria-hidden="true"></span>วันหยุด</span>
      </p>
    </section>

    <section
      v-if="view === VIEW_LIST"
      class="list-card"
      aria-label="รายการการลา"
      :aria-busy="loading ? 'true' : 'false'"
    >
      <div class="list-nav">
        <button type="button" class="list-nav-button" @click="moveRange('prev')">ก่อนหน้า</button>
        <button type="button" class="list-nav-button" @click="moveRange('next')">ถัดไป</button>
        <button type="button" class="list-nav-button" @click="moveRange('today')">วันนี้</button>
      </div>

      <p v-if="rangeLabel" class="list-range">{{ rangeLabel }}</p>
      <AppLoader v-if="loading" label="กำลังโหลด…" />

      <p v-if="errorMessage" class="list-empty">{{ errorMessage }}</p>
      <p v-else-if="!loading && listGroups.length === 0" class="list-empty">
        ไม่มีรายการการลาในช่วงนี้
      </p>

      <ul v-else class="day-list">
        <li v-for="group in listGroups" :key="group.date" :id="'leave-day-' + group.date" class="day-group">
          <h3 class="day-heading">{{ formatThaiDate(group.date) }}</h3>
          <ul class="rows">
            <template v-for="row in group.rows" :key="row.id">
              <li v-if="row.kind === 'holiday'" class="row row-holiday">
                <span class="row-name">{{ row.name || 'วันหยุด' }}</span>
                <span class="status pill-holiday">วันหยุด</span>
              </li>
              <li v-else class="row">
                <span class="row-name">{{ row.employeeName || '—' }}</span>
                <span
                  class="status"
                  :class="row.status === 'pending' ? 'is-pending' : 'is-approved'"
                >
                  {{ statusLabel(row.status) }}
                </span>
                <span class="row-meta">
                  <span class="row-dept">{{ row.departmentName || '—' }}</span>
                  <span class="row-type">{{ row.leaveTypeLabel || '—' }}</span>
                  <span class="row-dates">{{ formatThaiDateRange(row.startDate, row.endDate) }}</span>
                </span>
              </li>
            </template>
          </ul>
        </li>
      </ul>
    </section>

    <SheetDialog
      :open="dayPanel !== null"
      :title="dayPanel ? formatThaiDayHeading(dayPanel.date) : ''"
      @close="closeDayPanel"
    >
      <template #meta>
        <p class="day-panel-count">{{ dayCountLabel(dayPanel.approved) }}</p>
        <p v-if="dayPanel.pending > 0" class="day-panel-pending">รออนุมัติ {{ dayPanel.pending }} คน</p>
        <p v-if="dayPanel.holiday !== null" class="day-panel-holiday">
          วันหยุด{{ dayPanel.holiday ? ` · ${dayPanel.holiday}` : '' }}
        </p>
      </template>

      <div class="day-panel-body">
        <p v-if="dayPanel.rows.length === 0" class="day-panel-empty">
          {{ DAY_PANEL_EMPTY }}
        </p>

        <section
          v-for="group in groupedDayRows"
          :key="group.department"
          class="day-department"
        >
          <h3 class="day-department-name">{{ group.department }}</h3>

          <template v-for="row in group.rows" :key="row.id">
            <button
              type="button"
              class="day-person"
              :aria-expanded="expandedRowId === row.id ? 'true' : 'false'"
              @click="toggleRow(row)"
            >
              <span class="day-person-head">
                <span class="day-person-name">{{ row.employeeName || '—' }}</span>
                <span class="day-person-type">{{ row.leaveTypeLabel || '—' }}</span>
              </span>
              <span class="day-person-dates">
                {{ formatThaiDateRange(row.startDate, row.endDate) }}
              </span>
              <span class="day-person-hint">
                {{ row.detail ? 'ดูรายละเอียด' : 'รายละเอียดถูกจำกัดตามสิทธิ์' }}
              </span>
            </button>

            <div v-if="expandedRowId === row.id" class="day-person-detail">
              <LeaveRequestDetail v-if="row.detail" :request="toDetailRequest(row)" />
              <p v-else class="day-panel-empty">ไม่มีสิทธิ์ดูรายละเอียดใบลานี้</p>
            </div>
          </template>
        </section>
      </div>
    </SheetDialog>

    <Transition name="aside">
      <aside
        v-if="selected"
        class="panel"
        role="dialog"
        aria-modal="false"
        aria-labelledby="calendar-panel-title"
        @keydown.esc="closePanel"
      >
        <div class="panel-head">
          <h2 id="calendar-panel-title" class="panel-title">{{ selected.employeeName || '—' }}</h2>
          <button ref="panelClose" type="button" class="panel-close" @click="closePanel">ปิด</button>
        </div>

        <dl class="facts">
          <div class="fact">
            <dt>แผนก</dt>
            <dd>{{ selected.departmentName || '—' }}</dd>
          </div>
          <div class="fact">
            <dt>ประเภทการลา</dt>
            <dd>{{ selected.leaveTypeLabel || '—' }}</dd>
          </div>
          <div class="fact">
            <dt>วันที่</dt>
            <dd>{{ formatThaiDateRange(selected.startDate, selected.endDate) }}</dd>
          </div>
          <div class="fact">
            <dt>สถานะ</dt>
            <dd>
              <span class="status" :class="selected.status === 'pending' ? 'is-pending' : 'is-approved'">
                {{ statusLabel(selected.status) }}
              </span>
            </dd>
          </div>
        </dl>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>

.head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-end;
  justify-content: space-between;
  margin-bottom: 20px;
  padding: 16px 18px;
  border-radius: 20px;
}

.sub {
  margin: 4px 0 0;
  font-size: 16px;
  line-height: 1.6;
  color: var(--ink-body);
}

.filter {
  min-width: 180px;
}

/* The ปฏิทิน / รายการ switch, directly under the title. */
.view-switch {
  display: inline-flex;
  gap: 4px;
  margin: 0 0 12px;
  padding: 4px;
  background: var(--paper-glass-strong);
  border: 1px solid var(--paper-edge);
  border-radius: 999px;
}

.view-option {
  min-height: 44px;
  min-width: 88px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-body);
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.view-option.is-selected {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--on-ink);
}

.warning {
  margin: 0 0 8px;
  color: #8a4b06;
  font-size: 13px;
}

.alert {
  margin-bottom: 12px;
}

.calendar-card,
.list-card {
  position: relative;
  background: var(--paper);
  border: 1px solid var(--paper-edge);
  border-radius: 20px;
  padding: 16px;
  overflow: hidden;
}

/* Over the grid, not above it: changing month must not push the page down. */
.calendar-loading {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: grid;
  place-items: center;
  background: rgba(241, 237, 235, 0.72);
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--ink-body);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.swatch {
  width: 12px;
  height: 12px;
  border-radius: 4px;
  display: inline-block;
}

.swatch-approved {
  background: #1c6b3f;
}

.swatch-pending {
  background: #fff2df;
  border: 1px solid #b4690e;
}

.swatch-holiday {
  background: var(--edge);
  border: 1px solid var(--edge);
}

/* List view */
.list-nav {
  display: flex;
  gap: 8px;
}

.list-nav-button {
  flex: 1 1 0;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--edge);
  border-radius: 999px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.list-range {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--ink-muted);
}

.list-empty {
  margin: 16px 0 4px;
  text-align: center;
  font-size: 13px;
  color: var(--ink-muted);
}

.day-list {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: grid;
  gap: 16px;
}

.day-group {
  display: grid;
  gap: 6px;
  scroll-margin-top: 76px;
}

.day-heading {
  margin: 0;
  padding: 0 2px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}

.rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 8px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--paper-raised);
}

.row-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.row-meta {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  font-size: 13px;
  color: var(--ink-body);
}

.row-dept {
  font-weight: 600;
  color: var(--ink-body);
}

.row-dates {
  color: var(--ink-muted);
}

.row-holiday {
  background: var(--paper);
  border-style: dashed;
  border-color: var(--edge);
}

.pill-holiday {
  background: var(--paper);
  color: var(--ink);
  border: 1px dashed var(--edge);
}

:deep(.fc) {
  --fc-border-color: var(--line);
  --fc-today-bg-color: rgba(33, 33, 33, 0.06);
  --fc-page-bg-color: var(--paper-raised);
  --fc-neutral-bg-color: var(--paper);
  font-family: inherit;
  color: var(--ink);
}

:deep(.fc .fc-toolbar-title) {
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

/* FullCalendar's own controls are a toolbar row (prev/next/today) and two link
   rows inside the grid. The row or the cell grows to the tap target; no label or
   glyph shrinks. */
:deep(.fc .fc-button) {
  border-radius: 999px;
  min-height: 44px;
  min-width: 44px;
}

:deep(.fc .fc-col-header-cell-cushion) {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
}

/* The day's top strip grows to the tap target, and the events start below it, so
   the number's 44px box is never under the event layer. */
:deep(.fc .fc-daygrid-day-top) {
  min-height: 44px;
}

/* The number sits at the end of its row either way: the hit box grows leftwards,
   inside the day cell, so the calendar's grid does not change. */
:deep(.fc .fc-daygrid-day-number) {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  min-width: 44px;
  min-height: 44px;
}

/* Other-month dates are still text: FullCalendar fades them to 30%. */
:deep(.fc .fc-day-other .fc-daygrid-day-top) {
  opacity: 1;
  color: var(--ink-muted);
}

:deep(.fc .fc-button-primary) {
  background: var(--paper-raised);
  border-color: var(--edge);
  color: var(--ink);
  text-transform: none;
  font-weight: 600;
  font-family: inherit;
}

:deep(.fc .fc-button-primary:not(:disabled).fc-button-active),
:deep(.fc .fc-button-primary:not(:disabled):active) {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--on-ink);
}

:deep(.fc .fc-button:focus-visible),
:deep(.fc-event:focus-visible) {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
  box-shadow: none;
}

:deep(.fc-event) {
  cursor: pointer;
  border-radius: 8px;
  padding: 2px 6px;
  font-size: 13px;
  font-weight: 600;
  border-width: 1px;
}

:deep(.fc-event.holiday-event) {
  border-style: dashed;
  font-weight: 600;
}

.panel {
  position: fixed;
  top: 96px;
  right: 16px;
  width: min(340px, calc(100vw - 32px));
  background: var(--paper-raised);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: 0 18px 40px -18px rgba(33, 33, 33, 0.35);
  padding: 16px;
  z-index: 80;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.panel-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
}

.panel-close {
  border: 1px solid var(--edge);
  background: var(--paper-raised);
  border-radius: 999px;
  min-width: 44px;
  min-height: 44px;
  padding: 0 16px;
  font-family: inherit;
  font-size: 14px;
  color: var(--ink-body);
  cursor: pointer;
}

.facts {
  margin: 0;
  display: grid;
  gap: 8px;
}

.fact {
  display: grid;
  grid-template-columns: 96px 1fr;
  gap: 8px;
  font-size: 13px;
}

.fact dt {
  color: var(--ink-muted);
}

.fact dd {
  margin: 0;
  color: var(--ink);
  font-weight: 600;
}

.status {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
}

.is-approved {
  background: #e6f4ec;
  color: #1c6b3f;
}

.is-pending {
  background: #fff2df;
  color: #8a4b06;
}

@media (max-width: 720px) {
  .calendar-card {
    padding: 0;
  }

  .view-switch {
    display: flex;
    width: 100%;
  }

  .view-option {
    flex: 1 1 0;
    min-width: 0;
  }
}

/* Phones: a one-row toolbar, short weekdays, fixed-height cells and exactly
   one pill per day. No event elements or "+N" link exist to overflow. */
@media (max-width: 767px) {
  .head {
    margin-bottom: 10px;
  }

  .head .form-title {
    display: none;
  }

  .head .sub {
    font-size: 13px;
  }

  .calendar-card {
    padding: 0;
    border-radius: 16px;
    overflow: hidden;
  }

  .cal-toolbar {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 8px;
    padding: 8px;
    border-bottom: 1px solid var(--line);
  }

  .cal-toolbar-nav {
    display: flex;
    gap: 4px;
  }

  .cal-toolbar-button,
  .cal-toolbar-today {
    min-height: 44px;
    border: 1px solid var(--edge);
    border-radius: 999px;
    background: var(--paper-raised);
    color: var(--ink);
    font-family: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .cal-toolbar-button {
    min-width: 44px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .cal-toolbar-button .material-symbols-outlined {
    font-size: 22px;
  }

  .cal-toolbar-today {
    padding: 0 14px;
    font-size: 13px;
  }

  .cal-toolbar-title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  :deep(.fc) {
    --fc-today-bg-color: transparent;
  }

  :deep(.fc .fc-col-header-cell-cushion) {
    display: block;
    width: 100%;
    padding: 6px 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-muted);
    text-align: center;
    text-decoration: none;
  }

  :deep(.fc .fc-daygrid-day) {
    height: 56px;
    cursor: pointer;
  }

  :deep(.fc .fc-daygrid-day-frame) {
    min-height: 56px;
  }

  :deep(.fc .fc-daygrid-day-top) {
    display: block;
  }

  :deep(.fc .fc-daygrid-day-number) {
    display: block;
    width: 100%;
    padding: 4px 0 0;
    font-size: 13px;
    text-decoration: none;
  }

  :deep(.fc .fc-daygrid-day-events) {
    display: none;
  }

  :deep(.fc .fc-daygrid-day:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: -2px;
    box-shadow: none;
  }

  :deep(.fc .fc-daygrid-day.is-selected-day) {
    background: rgba(33, 33, 33, 0.06);
    box-shadow: inset 0 0 0 2px var(--ink);
  }

  :deep(.day-cell) {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-height: 34px;
    line-height: 1;
  }

  :deep(.day-cell-number) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
  }

  :deep(.fc-day-today .day-cell-number) {
    background: var(--ink);
    color: var(--on-ink);
  }

  :deep(.day-pill) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    height: 18px;
    padding: 0 6px;
    box-sizing: border-box;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
    line-height: 1;
  }

  :deep(.day-pill--approved) {
    background: #1c6b3f;
    color: var(--on-ink);
  }

  :deep(.day-pill--pending) {
    background: #fff2df;
    border: 1px solid #b4690e;
    color: #8a4b06;
  }

  :deep(.day-holiday-bar) {
    display: block;
    width: 14px;
    height: 3px;
    border-radius: 2px;
    background: var(--edge);
  }

  :deep(.fc .fc-day-other:not(.fc-day-today) .day-cell-number) {
    color: var(--ink-muted);
  }

  :deep(.fc .fc-day-other .day-pill),
  :deep(.fc .fc-day-other .day-holiday-bar) {
    display: none;
  }

  .legend {
    display: flex;
    flex-wrap: nowrap;
    justify-content: space-between;
    gap: 8px;
    margin: 10px 12px 12px;
    font-size: 13px;
  }

  .legend-item {
    gap: 5px;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }
}

@media (max-width: 640px) {
  .panel {
    top: auto;
    right: 0;
    left: 0;
    bottom: 0;
    width: auto;
    border-radius: 16px 16px 0 0;
    max-height: 70vh;
    overflow: auto;
  }
}

/* ---------- Day sheet content: SheetDialog owns the layer around it ---------- */
.day-panel-count {
  margin: 4px 0 0;
  font-size: 15px;
  color: var(--ink-body);
}

.day-panel-pending,
.day-panel-holiday {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-muted);
}

.day-panel-pending {
  color: #8a4b06;
}

.day-panel-body,
.day-department {
  display: grid;
  gap: 8px;
}

.day-panel-body {
  gap: 20px;
}

.day-panel-empty {
  margin: 8px 0;
  text-align: center;
  font-size: 15px;
  color: var(--ink-muted);
}

.day-department-name {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.day-person {
  display: grid;
  gap: 2px;
  width: 100%;
  min-height: 44px;
  padding: 12px 16px;
  border: 1px solid var(--edge);
  border-radius: 14px;
  background: var(--paper-raised);
  color: var(--ink);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.day-person[aria-expanded='true'] {
  border-color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--ink);
}

.day-person-head {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: baseline;
}

.day-person-name {
  font-size: 16px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.day-person-type,
.day-person-dates {
  font-size: 14px;
  color: var(--ink-body);
}

.day-person-hint {
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (hover: hover) and (pointer: fine) {
  .view-option:not(.is-selected):hover,
  .list-nav-button:hover {
    background: var(--paper);
  }

  .day-person:hover,
  .panel-close:hover {
    border-color: var(--ink);
  }

  :deep(.fc .fc-daygrid-day:hover) {
    background: rgba(33, 33, 33, 0.05);
  }

  :deep(.fc .fc-button-primary:not(:disabled):hover) {
    background: var(--ink);
    border-color: var(--ink);
    color: var(--on-ink);
  }
}

/* What a person opens rises once; nothing here loops. */
@keyframes view-in {
  from {
    opacity: 0;
    transform: translate3d(0, var(--motion-rise), 0);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .calendar-card,
  .list-card,
  .day-person-detail {
    animation: view-in var(--motion-hover) var(--motion-ease) backwards;
  }

  .view-option,
  .list-nav-button,
  .panel-close,
  .day-person,
  :deep(.fc .fc-daygrid-day) {
    transition: background-color var(--motion-release) ease, border-color var(--motion-release) ease, color var(--motion-release) ease;
  }

  .aside-enter-active {
    transition: opacity var(--motion-hover) var(--motion-ease), transform var(--motion-hover) var(--motion-ease);
  }

  .aside-leave-active {
    transition: opacity var(--motion-release) ease, transform var(--motion-release) ease;
  }

  .aside-enter-from,
  .aside-leave-to {
    opacity: 0;
    transform: translate3d(24px, 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .calendar-card,
  .list-card,
  .day-person-detail {
    animation: none;
  }
}
</style>
