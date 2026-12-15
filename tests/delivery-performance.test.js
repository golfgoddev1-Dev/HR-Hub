// Delivery checks for the /hr performance work: pages are their own chunks while
// the shell stays in the entry, no component imports a font from a CDN, the head
// carries the description and the noindex rule, robots.txt refuses every path,
// and source maps are not published.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const ROUTER = readSource(new URL('../src/router.js', import.meta.url))
const INDEX = readSource(new URL('../index.html', import.meta.url))
const ROBOTS = readSource(new URL('../public/robots.txt', import.meta.url))
const VITE = readSource(new URL('../vite.config.js', import.meta.url))
const PAGE_LOADING = readSource(
  new URL('../src/components/PageLoading.vue', import.meta.url)
)
const FONTS = readSource(new URL('../src/fonts.css', import.meta.url))
const HEADERS = readSource(new URL('../public/_headers', import.meta.url))
const SRC = fileURLToPath(new URL('../src', import.meta.url))

function vueFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return vueFiles(full)
    return entry.endsWith('.vue') ? [full] : []
  })
}

const LAZY_PAGES = [
  ...ROUTER.matchAll(/component: page\(\(\) => import\('\.\/pages\/([^']+)\.vue'\)\)/g),
].map((match) => match[1])

describe('route-level splitting', () => {
  it('keeps the shell static and every routed page in its own chunk', () => {
    expect(ROUTER).toContain("import RoleShell from './components/RoleShell.vue'")
    expect(ROUTER).toContain("import PageLoading from './components/PageLoading.vue'")
    expect(ROUTER).toContain('defineAsyncComponent')

    // No page is pulled into the entry bundle.
    expect(ROUTER).not.toMatch(/import \w*Page from '\.\/pages\//)
    expect(ROUTER).not.toMatch(/^import .* from '\.\/pages\//m)

    // PendingPage is both /pending and the catch-all, so count distinct files.
    expect(new Set(LAZY_PAGES).size).toBeGreaterThanOrEqual(30)
    expect(LAZY_PAGES.length).toBeGreaterThanOrEqual(30)
    for (const name of [
      'LoginPage',
      'HrHomePage',
      'LeaveHomePage',
      'LeaveCalendarPage',
      'MeetingBackfillImportPage',
      'ControllerOverviewPage',
      'AdminPage',
      'HrLeavePrintPage',
      'PendingPage',
    ]) {
      expect(LAZY_PAGES, name).toContain(name)
    }
  })

  it('loads the spreadsheet parser only when a file is chosen', () => {
    const page = readSource('src/pages/MeetingBackfillImportPage.vue')
    expect(page).not.toMatch(/^import \* as XLSX from 'xlsx'/m)
    expect(page).toContain("await import('xlsx')")
  })

  it('renders a content-area placeholder while a chunk loads, never a blank shell', () => {
    expect(ROUTER).toContain('loadingComponent: PageLoading')
    expect(ROUTER).toContain('delay: 0')
    expect(PAGE_LOADING).toContain('role="status"')
    expect(PAGE_LOADING).toContain('กำลังโหลด')
    // The shell components never become part of a lazy chunk.
    expect(ROUTER).not.toMatch(
      /import\('\.\/components\/(RoleShell|AppLayout|ControllerShell|AppDock|AdminNav|ControllerNav|NotificationBanner)/
    )
  })

  it('leaves the session and role guards exactly as they were', () => {
    expect(ROUTER).toContain('const session = await getSession()')
    expect(ROUTER).toContain('canOpenPath(session.role, to.path, session)')
    expect(ROUTER).toContain("meta: { requiresAuth: true, role: 'system_admin' }")
    expect(ROUTER).toContain("if (to.path === '/change-pin') {")
    expect(ROUTER).toContain("session.role === 'system_admin' || session.mustChangePin === true")
  })
})

describe('fonts', () => {
  it('has no per-component Google Fonts import left', () => {
    const offenders = vueFiles(SRC).filter((file) =>
      readSource(file).includes('fonts.googleapis.com')
    )

    expect(offenders).toEqual([])
  })

  it('self-hosts the icon font and keeps Google Fonts out of the app', () => {
    expect(INDEX).not.toContain('fonts.googleapis.com')
    expect(INDEX).not.toContain('fonts.gstatic.com')
    expect(INDEX).not.toContain('data-fonts')
    expect(HEADERS).not.toContain('fonts.googleapis.com')
    expect(HEADERS).not.toContain('fonts.gstatic.com')

    expect(FONTS).toContain("font-family: 'Material Symbols Outlined'")
    // Imported from src/ so Vite emits a content-hashed /assets URL: a new
    // subset never reuses the cached file of an older one.
    expect(FONTS).toContain("url('./assets/fonts/material-symbols-outlined.woff2')")
    expect(FONTS).not.toContain("url('/fonts/material-symbols-outlined.woff2')")
    expect(FONTS).toContain('.material-symbols-outlined {')
    expect(FONTS).toContain("font-feature-settings: 'liga'")

    const font = readFileSync(new URL('../src/assets/fonts/material-symbols-outlined.woff2', import.meta.url))
    expect(font.subarray(0, 4).toString('ascii')).toBe('wOF2')
    expect(font.length).toBeGreaterThan(10_000)
    expect(font.length).toBeLessThan(40_000)
  })

  it('self-hosts the text fonts from @fontsource', () => {
    const MAIN = readSource(new URL('../src/main.js', import.meta.url))

    expect(MAIN).toContain("import './fonts.css'")
    for (const file of [
      '@fontsource/prompt/thai-500.css',
      '@fontsource/prompt/latin-700.css',
      '@fontsource/sarabun/thai-400.css',
      '@fontsource/sarabun/latin-700.css',
      '@fontsource/ibm-plex-sans/latin-400.css',
      '@fontsource/ibm-plex-sans-thai/thai-400.css',
    ]) {
      expect(FONTS, file).toContain(file)
    }
  })
})

describe('SEO and robots', () => {
  it('describes the system and refuses indexing', () => {
    expect(INDEX).toContain(
      '<meta name="description" content="ระบบบริการงานบุคคลและสวัสดิการพนักงาน" />'
    )
    expect(INDEX).toContain('<meta name="robots" content="noindex, nofollow" />')
  })

  it('ships a robots.txt that disallows every path', () => {
    expect(ROBOTS).toContain('User-agent: *')
    expect(ROBOTS).toContain('Disallow: /')
    expect(ROBOTS).not.toContain('Allow:')
  })
})

describe('source maps', () => {
  it('does not publish source maps', () => {
    expect(VITE).not.toMatch(/sourcemap:\s*(true|'inline'|"inline")/)
    expect(VITE).not.toContain('build: {')
  })
})
