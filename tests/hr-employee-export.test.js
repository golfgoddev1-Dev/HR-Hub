// @vitest-environment happy-dom
// The export picker: the three columns every file carries, the five that are a
// choice, the request it sends (unchanged search, column keys only), the blob it
// hands to the browser, and the inks of the near-opaque card it draws on.
//
// The contrast maths self-tests with known pairs first, like the page's own
// test, so a broken formula cannot report optimistic numbers.
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readSource } from './helpers/read-source.js'

const COMPONENT_PATH = 'src/components/HrEmployeeExportDialog.vue'
// The finder that opens the picker is the merged employee page's manager.
const PAGE_SOURCE = readSource('src/components/EmployeeDirectoryManager.vue')
const SOURCE = readSource(COMPONENT_PATH)
const STYLES = [...SOURCE.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
  .map((match) => match[1])
  .join('\n')
const CSS = STYLES.replace(/\/\*[\s\S]*?\*\//g, '')

// --- colour maths ----------------------------------------------------------

function parseColor(value) {
  const text = String(value).trim()
  const hex = /^#([0-9a-f]{6})$/i.exec(text)
  if (hex) {
    const digits = hex[1]
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
      a: 1,
    }
  }
  const rgba = /rgba?\(([^)]+)\)/.exec(text)
  if (!rgba) throw new Error(`cannot read colour "${value}"`)
  const parts = rgba[1].split(/[,\s/]+/).filter(Boolean).map(Number)
  return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] === undefined ? 1 : parts[3] }
}

function luminance({ r, g, b }) {
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(foreground, background) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

function over(top, bottom) {
  const alpha = top.a
  return {
    r: top.r * alpha + bottom.r * (1 - alpha),
    g: top.g * alpha + bottom.g * (1 - alpha),
    b: top.b * alpha + bottom.b * (1 - alpha),
    a: 1,
  }
}

const SCENE_DARKEST = parseColor('#3730a3')

function tintAlpha(token) {
  const match = new RegExp(`${token}:\\s*rgba\\(255,\\s*255,\\s*255,\\s*([\\d.]+)\\)`).exec(STYLES)
  if (!match) throw new Error(`${token} is not declared as a translucent white tint`)
  return Number(match[1])
}

const CARD_BACKDROP = over({ ...parseColor('#ffffff'), a: tintAlpha('--export-card') }, SCENE_DARKEST)
const CHIP_BACKDROP = over({ ...parseColor('#eef2ff'), a: 0.9 }, CARD_BACKDROP)

function blockFor(selector) {
  const start = CSS.indexOf(selector)
  if (start === -1) return ''
  const open = CSS.indexOf('{', start)
  let depth = 0
  for (let index = open; index < CSS.length; index += 1) {
    if (CSS[index] === '{') depth += 1
    if (CSS[index] === '}') {
      depth -= 1
      if (depth === 0) return CSS.slice(open + 1, index)
    }
  }
  return ''
}

const TEXT_PAIRS = [
  ['หัวข้อหน้าต่าง #1e1b4b', parseColor('#1e1b4b'), CARD_BACKDROP],
  ['ขอบเขต #334155', parseColor('#334155'), CARD_BACKDROP],
  ['คำอธิบาย #475569', parseColor('#475569'), CARD_BACKDROP],
  ['หัวข้อกลุ่ม #475569', parseColor('#475569'), CARD_BACKDROP],
  ['ชิปคอลัมน์บังคับ #1e1b4b', parseColor('#1e1b4b'), CHIP_BACKDROP],
  ['เครื่องหมายถูก #1c6b3f', parseColor('#1c6b3f'), CHIP_BACKDROP],
  ['ชื่อคอลัมน์เลือก #1e1b4b', parseColor('#1e1b4b'), CARD_BACKDROP],
  ['ปุ่มยกเลิก #1e1b4b', parseColor('#1e1b4b'), CARD_BACKDROP],
  ['ปุ่มส่งออก #ffffff', parseColor('#ffffff'), parseColor('#4338ca')],
  ['ข้อความผิดพลาด #a01b1b', parseColor('#a01b1b'), parseColor('#fdecec')],
]

// --- the component ---------------------------------------------------------

import HrEmployeeExportDialog from '../src/components/HrEmployeeExportDialog.vue'

function fileResponse({ count = 3, truncated = '0', name = 'employees-export-2026-12-08.xlsx' } = {}) {
  const headers = {
    'Content-Disposition': `attachment; filename="${name}"`,
    'X-Export-Count': String(count),
    'X-Export-Truncated': truncated,
  }
  return {
    ok: true,
    blob: async () => new Blob(['xlsx'], { type: 'application/vnd.ms-excel' }),
    headers: { get: (key) => headers[key] ?? null },
  }
}

function mountDialog(props = {}) {
  return mount(HrEmployeeExportDialog, {
    props: { open: true, query: '', ...props },
    attachTo: document.body,
    // The card is teleported to <body>; the stub keeps it inside the wrapper.
    global: { stubs: { teleport: true } },
  })
}

describe('HR employee export dialog', () => {
  let fetchMock
  let clickSpy

  beforeEach(() => {
    fetchMock = vi.fn(async () => fileResponse())
    vi.stubGlobal('fetch', fetchMock)
    URL.createObjectURL = vi.fn(() => 'blob:export')
    URL.revokeObjectURL = vi.fn()
    clickSpy = vi.fn()
    HTMLAnchorElement.prototype.click = clickSpy
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('locks the three columns every file carries', () => {
    const wrapper = mountDialog()
    const fixed = wrapper.findAll('.fixed-item').map((item) => item.text())
    expect(fixed).toEqual(['✓รหัสพนักงาน', '✓ชื่อ-นามสกุล', '✓แผนก'])

    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(5)
    // The fixed names are text, not controls: they cannot be unticked.
    expect(wrapper.findAll('.fixed-item input')).toHaveLength(0)

    const labels = wrapper.findAll('.choice-label').map((item) => item.text())
    expect(labels).toEqual(['ตำแหน่ง', 'อีเมล', 'เบอร์โทร', 'สถานะการใช้งาน', 'วันที่บันทึกในระบบ'])
    wrapper.unmount()
  })

  it('never fetches until the export button is pressed', () => {
    const wrapper = mountDialog({ query: 'สมชาย' })
    expect(fetchMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('sends only the chosen column keys, in the file order', async () => {
    const wrapper = mountDialog()
    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    await checkboxes[1].setValue(true) // email
    await checkboxes[0].setValue(true) // position

    await wrapper.find('.export-btn.primary').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/hr/employees/export?columns=position,email')
    expect(options).toEqual({ credentials: 'same-origin' })
    wrapper.unmount()
  })

  it('carries the page search as q, and sends no columns when none are ticked', async () => {
    const wrapper = mountDialog({ query: '  สมชาย  ' })
    await wrapper.find('.export-btn.primary').trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls[0][0]).toBe(
      `/api/hr/employees/export?q=${encodeURIComponent('สมชาย')}`
    )
    wrapper.unmount()

    fetchMock.mockClear()
    const plain = mountDialog()
    await plain.find('.export-btn.primary').trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/hr/employees/export')
    plain.unmount()
  })

  it('saves the file the Worker named and reports the count', async () => {
    const wrapper = mountDialog()
    await wrapper.find('.export-btn.primary').trigger('click')
    await flushPromises()

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('exported')?.[0]?.[0]).toEqual({ count: 3, truncated: false })
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('reports a truncated file instead of claiming it is complete', async () => {
    fetchMock.mockResolvedValueOnce(fileResponse({ count: 5000, truncated: '1' }))
    const wrapper = mountDialog()
    await wrapper.find('.export-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('exported')?.[0]?.[0]).toEqual({ count: 5000, truncated: true })
    wrapper.unmount()
  })

  it('shows the Worker message when the export is refused', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ ok: false, message: 'ไม่มีสิทธิ์เข้าถึงส่วนนี้' }),
    })
    const wrapper = mountDialog()
    await wrapper.find('.export-btn.primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.export-error').text()).toBe('ไม่มีสิทธิ์เข้าถึงส่วนนี้')
    expect(wrapper.emitted('exported')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    wrapper.unmount()
  })

  it('closes on Escape and puts focus on the cancel button when it opens', async () => {
    const wrapper = mountDialog({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.find('.export-btn.ghost').element)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps the card inside the glass band', () => {
    const alpha = tintAlpha('--export-card')
    expect(alpha).toBeGreaterThanOrEqual(0.86)
    expect(alpha).toBeLessThanOrEqual(0.97)
    expect(blockFor('.export-card {')).toContain('background-color: var(--export-card)')
  })

  it('passes the sampler self-check before measuring the card', () => {
    expect(contrast(parseColor('#000000'), parseColor('#ffffff'))).toBeCloseTo(21, 2)
    expect(contrast(parseColor('#475569'), parseColor('#ffffff'))).toBeCloseTo(7.58, 1)
    expect(contrast(parseColor('#1e1b4b'), parseColor('#ffffff'))).toBeCloseTo(15.99, 1)
    expect(contrast(parseColor('#ffffff'), parseColor('#4f46e5'))).toBeCloseTo(6.29, 1)
  })

  it('holds every ink at 4.5:1 against its worst-case backdrop', () => {
    for (const [name, ink, backdrop] of TEXT_PAIRS) {
      expect(contrast(ink, backdrop), name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps every control at 44px and moves only colour on hover', () => {
    expect(blockFor('.choice {')).toContain('min-height: 44px')
    expect(blockFor('.export-btn {')).toContain('min-height: 44px')

    const hoverQuery = CSS.indexOf('@media (hover: hover) and (pointer: fine)')
    expect(hoverQuery).toBeGreaterThan(-1)
    expect(CSS.indexOf(':hover')).toBeGreaterThan(hoverQuery)

    for (const entry of [...CSS.matchAll(/transition:\s*([^;]+);/g)].map((match) => match[1])) {
      for (const part of entry.split(',')) {
        const property = part.trim().split(/\s+/)[0]
        if (property === 'none') continue
        expect(['background-color', 'border-color', 'color', 'box-shadow', 'outline-color']).toContain(
          property
        )
      }
    }
  })

  it('draws no entrance and respects reduced motion', () => {
    expect(CSS).not.toMatch(/@keyframes/)
    expect(CSS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(blockFor('@media (prefers-reduced-motion: reduce)')).toContain('transition: none')
  })
})

describe('the finder keeps its contract', () => {
  it('adds the opener as a button and the picker as its own component', () => {
    expect(PAGE_SOURCE).toContain('class="btn btn-ghost export-open" @click="openExport"')
    expect(PAGE_SOURCE).toContain("defineAsyncComponent(() => import('./HrEmployeeExportDialog.vue'))")
    expect(PAGE_SOURCE).toContain('<HrEmployeeExportDialog')
    expect(PAGE_SOURCE).toContain(':query="query"')
    // The column checkboxes live only in the picker.
    expect(PAGE_SOURCE).not.toMatch(/type="checkbox"|type="radio"/)
  })
})
