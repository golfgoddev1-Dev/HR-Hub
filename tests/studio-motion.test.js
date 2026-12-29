// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { bendFor, installStudioMotion } from '../src/lib/studio-motion.js'
import { readSource } from './helpers/read-source.js'

describe('pointer and scroll motion', () => {
  let release = () => {}
  let frames = []
  const flush = (count) => {
    for (let turn = 0; turn < count; turn += 1) frames.splice(0).forEach((fn) => fn(1000 + turn * 16))
  }
  const setup = (html) => {
    frames = []
    vi.stubGlobal('requestAnimationFrame', (fn) => frames.push(fn))
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames = []
    })
    document.body.innerHTML = html
    for (const element of document.querySelectorAll('*')) {
      element.getBoundingClientRect = () => ({ left: 0, top: 10, bottom: 210, width: 300, height: 200 })
    }
    const gsap = { to: vi.fn(), set: vi.fn(), killTweensOf: vi.fn() }
    release = installStudioMotion(gsap)
    return gsap
  }

  afterEach(() => {
    release()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  const scroll = (to) => {
    Object.defineProperty(window, 'scrollY', { value: to, configurable: true, writable: true })
    window.dispatchEvent(new Event('scroll'))
  }

  it('bends with the scroll speed, within a limit, and less on a tall panel', () => {
    expect(bendFor(0, 200)).toBe(0)
    expect(bendFor(1000, 200)).toBe(6)
    expect(bendFor(-1000, 200)).toBe(-6)
    expect(bendFor(1000, 3600)).toBeCloseTo(0.6)
  })

  it('bends plain cards only, puts them back, and stops its loop at rest', () => {
    scroll(0)
    const gsap = setup(
      '<div class="app-layout-inner"><main><i class="card" id="plain"></i>' +
        '<i class="card" id="form"><input class="form-control"></i><i class="card" id="data"><table></table></i></main></div>'
    )
    scroll(300)
    flush(4)
    const bent = new Set(gsap.set.mock.calls.map(([element]) => element.id))
    expect([...bent]).toEqual(['plain'])
    flush(200)
    expect(gsap.set.mock.calls.at(-1)[1]).toEqual({ clearProps: 'transform' })
    expect(frames).toHaveLength(0)
    scroll(0)
  })

  it('leaves no transform on a wrapper under the pointer, and never bends one with an open panel', () => {
    scroll(0)
    const gsap = setup(
      '<div class="app-layout-inner"><main><section id="wrap"></section><section id="open"><aside role="dialog"></aside></section></main></div>'
    )
    const wrap = document.getElementById('wrap')
    const matches = wrap.matches.bind(wrap)
    wrap.matches = (selector) => selector === ':hover' || matches(selector)
    scroll(300)
    flush(200)
    expect([...new Set(gsap.set.mock.calls.map(([element]) => element.id))]).toEqual(['wrap'])
    expect(gsap.set.mock.calls.at(-1)).toEqual([wrap, { clearProps: 'transform' }])
    scroll(0)
  })

  it('draws one hidden-from-readers ring that leaves text fields alone, and removes it', () => {
    setup('<button id="b">x</button><input id="t">')
    const ring = document.querySelector('.cursor-ring')
    expect(ring.getAttribute('aria-hidden')).toBe('true')
    const move = (id) => {
      const event = new Event('pointermove', { bubbles: true })
      Object.assign(event, { clientX: 40, clientY: 40, pointerType: 'mouse' })
      document.getElementById(id).dispatchEvent(event)
      flush(120)
      return Number(/scale\(([\d.e-]+)/.exec(ring.style.transform)[1])
    }
    expect(move('b')).toBeGreaterThan(1.4)
    expect(move('t')).toBeLessThan(0.05)
    release()
    expect(document.querySelector('.cursor-ring')).toBeNull()
  })

  it('runs for a real mouse only and never hides the system pointer', () => {
    expect(readSource('src/lib/motion.js')).toContain('finePointer() ? installStudioMotion(gsap, root) : () => {}')
    expect(readSource('src/styles.css')).not.toContain('cursor: none')
  })
})
