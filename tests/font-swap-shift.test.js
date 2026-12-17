// Source checks for three late font-swap layout shifts found by the route audit:
// - Material Symbols ligatures collapse while the icon font loads, so the icon
//   box must be reserved at one em square and clip the fallback text;
// - the admin nav links must use the preloaded Sarabun 600 face, not the 400
//   face that swaps in later and widens every label;
// - the registration card title must use the preloaded Prompt 600 face, not
//   the 700 face that swaps in during the fade-slide transition.

import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const FONTS = readSource('src/fonts.css')
const MAIN = readSource('src/main.js')
const ADMIN_NAV = readSource('src/components/AdminNav.vue')
const REGISTER = readSource('src/pages/RegisterPage.vue')

/** The declaration block that follows `selector`, up to its closing brace. */
function blockOf(source, selector) {
  const start = source.indexOf(`${selector} {`)
  if (start === -1) return ''
  const end = source.indexOf('}', start)
  return end === -1 ? '' : source.slice(start, end)
}

/** The declared property value, or null when the block sets none. */
function valueOf(block, property) {
  const match = new RegExp(`(?:^|[;{\\s])${property}:\\s*([^;]+);`).exec(block)
  if (!match) return null
  return match[1].replace('!important', '').trim()
}

describe('reserved Material Symbols icon box', () => {
  it('reserves a one-em square and clips the fallback ligature text', () => {
    const icon = blockOf(FONTS, '.material-symbols-outlined')
    expect(valueOf(icon, 'width')).toBe('1em')
    expect(valueOf(icon, 'height')).toBe('1em')
    expect(valueOf(icon, 'overflow')).toBe('hidden')
    expect(valueOf(icon, 'white-space')).toBe('nowrap')
  })
})

describe('preloaded 600 weights on the fixed surfaces', () => {
  it('preloads Sarabun 600 Thai and Prompt 600 Thai in the entry script', () => {
    expect(MAIN).toContain("import sarabunThai600 from '@fontsource/sarabun/files/sarabun-thai-600-normal.woff2?url'")
    expect(MAIN).toContain("import promptThai600 from '@fontsource/prompt/files/prompt-thai-600-normal.woff2?url'")
    const loop = /for \(const href of \[([^\]]+)\]\)/.exec(MAIN)
    expect(loop, 'preload loop').toBeTruthy()
    expect(loop[1]).toContain('sarabunThai600')
    expect(loop[1]).toContain('promptThai600')
  })

  it('keeps the matching 600 @fontsource faces imported', () => {
    for (const file of [
      '@fontsource/sarabun/thai-600.css',
      '@fontsource/sarabun/latin-600.css',
      '@fontsource/prompt/thai-600.css',
      '@fontsource/prompt/latin-600.css',
    ]) {
      expect(FONTS, file).toContain(file)
    }
  })

  it('sets admin nav links to Sarabun 600', () => {
    const link = blockOf(ADMIN_NAV, '.nav-link')
    expect(valueOf(link, 'font-weight')).toBe('600')
    // The active rule must not swap to a different weight.
    const active = valueOf(blockOf(ADMIN_NAV, '.nav-link-active'), 'font-weight')
    expect(active === null || active === '600').toBe(true)
  })

  it('sets registration card titles to Prompt 600', () => {
    const title = blockOf(REGISTER, '.card-title')
    expect(valueOf(title, 'font-weight')).toBe('600')
  })
})
