// @vitest-environment happy-dom
// What a press and a dialog do for the person using them, by behaviour.
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

const tweens = vi.hoisted(() => [])
vi.mock('gsap', () => ({
  gsap: { to: (element, vars) => tweens.push({ element, vars }), killTweensOf() {} },
}))

import SheetDialog from '../src/components/SheetDialog.vue'
import { installUiMotion } from '../src/lib/motion.js'

afterEach(() => {
  tweens.length = 0
  document.body.innerHTML = ''
})

const fire = (target, type) => target.dispatchEvent(new Event(type, { bubbles: true }))

describe('press feedback', () => {
  it('lets the pressed button go when the pointer is lifted elsewhere', async () => {
    document.body.innerHTML = '<button id="a">a</button><p id="b">b</p>'
    const button = document.getElementById('a')
    const stop = await installUiMotion(document)
    fire(button, 'pointerdown')
    fire(document.getElementById('b'), 'pointerup')
    stop()
    expect(tweens.map(({ element, vars }) => [element, vars.scale])).toEqual([[button, 0.97], [button, 1]])
    // No inline transform stays behind to fight the page's own CSS.
    expect(tweens[1].vars.clearProps).toBe('transform')
  })

  it('does not press a disabled button', async () => {
    document.body.innerHTML = '<button disabled>a</button>'
    const stop = await installUiMotion(document)
    fire(document.querySelector('button'), 'pointerdown')
    stop()
    expect(tweens).toEqual([])
  })
})

describe('the sheet dialog', () => {
  const key = (name, shiftKey = false) =>
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true }))

  it('takes focus, keeps Tab inside, closes on Escape and gives focus back', async () => {
    document.body.innerHTML = '<button id="opener">open</button><div id="app"></div>'
    const opener = document.getElementById('opener')
    opener.focus()
    const wrapper = mount(SheetDialog, {
      attachTo: '#app',
      props: { open: false, title: 'รายละเอียด' },
      slots: { default: '<button id="last">last</button>' },
      global: { stubs: { transition: false } },
    })
    await wrapper.setProps({ open: true })
    expect(document.documentElement.style.overflow).toBe('hidden')
    await vi.waitFor(() => expect(document.activeElement.textContent.trim()).toBe('ปิด'))

    key('Tab', true)
    expect(document.activeElement.id).toBe('last')
    key('Tab')
    expect(document.activeElement.textContent.trim()).toBe('ปิด')

    key('Escape')
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
    expect(document.documentElement.style.overflow).toBe('')
    wrapper.unmount()
  })
})
