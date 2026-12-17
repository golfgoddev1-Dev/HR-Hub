// Skeleton loading: the shared placeholder is decorative, announced once to
// screen readers, animates transform only, and is off under reduced motion.
// The primary pages and lists use it instead of the flying-files loader.
import { describe, expect, it } from 'vitest'

import { readSource } from './helpers/read-source.js'

const SKELETON = readSource('src/components/SkeletonList.vue')
const PAGE_LOADING = readSource('src/components/PageLoading.vue')

describe('SkeletonList', () => {
  it('is decorative for sighted users and announces one status for screen readers', () => {
    expect(SKELETON).toContain('aria-hidden="true"')
    expect(SKELETON).toContain('role="status"')
    expect(SKELETON).toContain('aria-live="polite"')
    expect(SKELETON).toContain('{{ label }}')
    expect(SKELETON).toContain('position: absolute')
    expect(SKELETON).toContain('clip-path: inset(50%)')
  })

  it('keeps bars static: no shimmer layer or loop competes with LCP', () => {
    expect(SKELETON).not.toContain('@keyframes')
    expect(SKELETON).not.toContain('animation:')
    expect(SKELETON).not.toContain('::after')
    expect(SKELETON).not.toContain('backdrop-filter')
  })

  it('uses the page ink token for its divider and no new text ink', () => {
    expect(SKELETON).toContain('var(--line, rgba(30, 27, 75, 0.12))')
    // The skeleton has no visible text, only bars; no contrast pair is added.
    expect(SKELETON).toContain('background: rgba(30, 27, 75, 0.12)')
  })
})

describe('PageLoading uses a page-shaped skeleton', () => {
  it('keeps the status role and loading text for assistive tech', () => {
    expect(PAGE_LOADING).toContain('role="status"')
    expect(PAGE_LOADING).toContain('aria-live="polite"')
    expect(PAGE_LOADING).toContain('aria-label="กำลังโหลดหน้า"')
    expect(PAGE_LOADING).toContain('กำลังโหลด')
  })

  it('renders a light header and list skeleton without blur or animation', () => {
    expect(PAGE_LOADING).toContain('page-loading__head')
    expect(PAGE_LOADING).toContain('page-loading__row')
    expect(PAGE_LOADING).not.toContain("import SkeletonList")
    expect(PAGE_LOADING).toContain('var(--glass-tint-strong)')
    expect(PAGE_LOADING).not.toContain('backdrop-filter')
    expect(PAGE_LOADING).not.toContain('box-shadow')
    expect(PAGE_LOADING).not.toContain('animation:')
  })
})

describe('main pages and lists use the skeleton while loading', () => {
  const pages = [
    'src/pages/LeaveHomePage.vue',
    'src/pages/LeaveApprovalsPage.vue',
    'src/pages/HrLeaveRequestsPage.vue',
    'src/pages/HrEmployeesPage.vue',
    'src/pages/AdminAuditPage.vue',
    'src/pages/RegistrantsPage.vue',
  ]

  for (const path of pages) {
    it(path, () => {
      const source = readSource(path)
      expect(source).toContain("import SkeletonList from '../components/SkeletonList.vue'")
      expect(source).toContain('<SkeletonList')
      expect(source).not.toContain('<AppLoader')
    })
  }

  it('reserves the leave home showcase while its requests load', () => {
    const source = readSource('src/pages/LeaveHomePage.vue')
    expect(source).toContain('class="showcase showcase-loading"')
    expect(source).toContain('class="stack-skeleton"')
    expect(source).not.toContain('skeleton-bar::after')
    expect(source).not.toContain('shimmerSweep')
  })
})
