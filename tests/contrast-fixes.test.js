// The two contrast items left open on fix/tap-targets-44: the browser's own
// placeholder grey (#757575, 4.43:1 on the employees search fill) and the pale
// control borders (#d8e4de / #cfdcda / #d8e3e1, 1.31 to 1.41:1 on white).
//
// Both fixes are colour-only: the same rules, the same sizes, the same copy.
// These checks pin the declarations, so a later edit cannot quietly put the pale
// value or the browser default back, and they prove the new pair reaches the
// ratio it is there for. The colour maths is self-tested with known pairs first.

import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const SEARCH = readSource('src/components/EmployeeDirectoryManager.vue')
const BACKFILL = readSource('src/pages/MeetingBackfillHistoryPage.vue')
const CALENDAR = readSource('src/components/LeaveCalendarView.vue')
const SWITCH = readSource('src/components/NotificationSwitch.vue')
const PILLS = [
  'src/pages/ControllerDashboardPage.vue',
  'src/pages/ControllerQrPage.vue',
  'src/pages/ControllerRosterPage.vue',
  'src/pages/RegistrantsPage.vue',
].map((path) => ({ path, css: styles(readSource(path)) }))

// The two links the first pass left out: the export on the backfill page and the
// template download on the meeting import page. The HR one is a shared .form-btn.
const LINK_FILES = [
  { path: 'src/pages/MeetingBackfillHistoryPage.vue', selector: '.export-link' },
  { path: 'src/pages/MeetingBackfillImportPage.vue', selector: '.template-link' },
].map(({ path, selector }) => ({ path, selector, css: styles(readSource(path)) }))

const BORDER = '#6f9085'
const PLACEHOLDER = '#475569'

function styles(source) {
  return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1])
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
}

/** The body of every rule whose selector list contains `selector`. */
function ruleBody(css, selector) {
  const wanted = selector.replace(/\s+/g, ' ')
  const rules = css.match(/[^{}]+\{[^{}]*\}/g) ?? []
  return rules
    .filter((rule) => {
      const head = rule.slice(0, rule.indexOf('{'))
      return head
        .split(',')
        .map((part) => part.trim().replace(/\s+/g, ' '))
        .includes(wanted)
    })
    .map((rule) => rule.slice(rule.indexOf('{') + 1))
    .join('\n')
}

// --- colour maths ----------------------------------------------------------

function rgb(hex) {
  const text = hex.trim().replace('#', '')
  return {
    r: parseInt(text.slice(0, 2), 16),
    g: parseInt(text.slice(2, 4), 16),
    b: parseInt(text.slice(4, 6), 16),
  }
}

function luminance(hex) {
  const { r, g, b } = rgb(hex)
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('the colour maths', () => {
  it('reproduces the known pairs', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1)
    expect(contrast('#475569', '#ffffff')).toBeCloseTo(7.58, 1)
    expect(contrast('#1e1b4b', '#ffffff')).toBeCloseTo(15.99, 1)
    expect(contrast('#ffffff', '#4f46e5')).toBeCloseTo(6.29, 1)
  })
})

describe('the shared tokens', () => {
  // The contrast suites compare hex values, so a token change has to land here first.
  it('still hold the values those suites measure', () => {
    const css = readSource('src/styles.css')
    for (const token of [
      '--ink: #212121',
      '--ink-body: #3d3937',
      '--ink-muted: #5f5a58',
      '--on-ink: #faf6f4',
      '--paper: #f1edeb',
      '--paper-raised: #faf6f4',
      '--scene: #f0dedb',
      '--edge: #8a8380',
      '--danger: #a01b1b',
    ]) {
      expect(css).toContain(`  ${token};`)
    }
  })
})

describe('the placeholder ink', () => {
  it('reaches 4.5:1 on the fill it sits on', () => {
    expect(contrast(PLACEHOLDER, '#f8fbfa')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(PLACEHOLDER, '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })

  it('is set explicitly on the employees search, which both pages share', () => {
    // /hr/employees/manage and /meeting/controller/employees render
    // EmployeeDirectoryManager, so one rule covers both.
    const body = ruleBody(styles(SEARCH), '.search input::placeholder')
    // The shared muted ink for HR; the controller's own scope keeps #475569.
    expect(body).toContain('var(--ink-muted)')
    expect(styles(SEARCH)).toContain(`--ink-muted: ${PLACEHOLDER}`)
    expect(contrast('#5f5a58', '#faf6f4')).toBeGreaterThanOrEqual(4.5)
    expect(body).toContain('opacity: 1')
  })

  it('is set explicitly on the backfill filters', () => {
    const css = styles(BACKFILL)
    expect(ruleBody(css, '.field input::placeholder')).toContain(PLACEHOLDER)
    expect(ruleBody(css, '.search-row input::placeholder')).toContain(PLACEHOLDER)
  })
})

describe('the control borders', () => {
  it('reach 3:1 on every light background they sit on', () => {
    for (const background of ['#ffffff', '#f8fbfa', '#f0f7f6']) {
      expect(contrast(BORDER, background)).toBeGreaterThanOrEqual(3)
    }
  })

  it('are what the pale values were not', () => {
    for (const pale of ['#cfdcda', '#d8e4de', '#d8e3e1']) {
      expect(contrast(pale, '#ffffff')).toBeLessThan(3)
    }
  })

  it('are on the backfill input and select', () => {
    const body = ruleBody(styles(BACKFILL), '.field input')
    expect(body).toContain(BORDER)
    expect(body).not.toContain('#cfdcda')
    expect(ruleBody(styles(BACKFILL), '.field select')).toContain(BORDER)
  })

  it('are on the calendar buttons', () => {
    const body = ruleBody(styles(CALENDAR), ':deep(.fc .fc-button-primary)')
    expect(body).toContain('border-color: var(--edge)')
  })

  it('are on the notification switch outline', () => {
    const body = ruleBody(styles(SWITCH), '.notify-switch')
    expect(body).toContain('border: 1px solid var(--edge)')
    // --edge on both paper fills.
    for (const paper of ['#f1edeb', '#faf6f4']) expect(contrast('#8a8380', paper)).toBeGreaterThanOrEqual(3)
  })

  it('are on the import and export links', () => {
    for (const { path, selector, css } of LINK_FILES) {
      const body = ruleBody(css, selector)
      expect(body, path).toContain(`border: 1px solid ${BORDER}`)
      expect(body, path).not.toContain('#cfdcda')
    }
  })

  it('are on every controller pill and the menu button', () => {
    for (const { path, css } of PILLS) {
      const body = ruleBody(css, '.back-link')
      expect(body, path).toContain(`border: 1px solid ${BORDER}`)
      expect(body, path).not.toContain('#d8e4de')
    }
  })
})

describe('the employee import file picker', () => {
  it('keeps the file input in the tab order', () => {
    const body = ruleBody(styles(readSource('src/pages/HrEmployeeImportPage.vue')), '.file-pick input')
    expect(body).not.toContain('display: none')
    expect(body).not.toContain('visibility: hidden')
  })
})

describe('the employee directory palettes', () => {
  it('keeps the HR and meeting controller inks and borders above the floor', () => {
    const css = styles(SEARCH)
    for (const token of ['--accent-deep: var(--ink)', '--wash: var(--scene)', '--control-line: var(--edge)', '--accent-deep: #115447']) {
      expect(css).toContain(token)
    }
    for (const [ink, fill] of [
      ['#212121', '#f0dedb'],
      ['#5f5a58', '#f0dedb'],
      ['#faf6f4', '#212121'],
      ['#12343b', '#f0f7f6'],
      ['#115447', '#f0f7f6'],
      ['#ffffff', '#176c5b'],
    ]) {
      expect(contrast(ink, fill), `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5)
    }
    for (const border of ['#8a8380', BORDER]) {
      expect(contrast(border, '#faf6f4'), border).toBeGreaterThanOrEqual(3)
    }
  })
})
