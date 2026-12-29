// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import FormDialog from '../src/components/FormDialog.vue'

let wrapper
let opener

async function openDialog() {
  opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  wrapper = mount(FormDialog, {
    attachTo: document.body,
    props: { open: false, titleId: 't', title: 'หัวข้อ' },
    slots: { default: '<button id="a" data-autofocus>a</button><button id="b">b</button>' },
    global: { stubs: { transition: true } },
  })
  await wrapper.setProps({ open: true })
  await nextTick()
  return document.querySelector('[role="dialog"]')
}

const press = (key) =>
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

afterEach(() => {
  wrapper?.unmount()
  opener?.remove()
})

describe('FormDialog', () => {
  it('is named, takes focus on open and gives it back on close', async () => {
    const panel = await openDialog()
    expect(document.getElementById(panel.getAttribute('aria-labelledby')).textContent).toBe('หัวข้อ')
    expect(document.activeElement.id).toBe('a')
    expect(document.documentElement.style.overflow).toBe('hidden')

    await wrapper.setProps({ open: false })
    await nextTick()
    expect(document.activeElement).toBe(opener)
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('closes on Escape and the backdrop, but not while a request runs', async () => {
    await openDialog()
    press('Escape')
    document.querySelector('.dialog-layer').click()
    expect(wrapper.emitted('close')).toHaveLength(2)

    await wrapper.setProps({ busy: true })
    press('Escape')
    document.querySelector('.dialog-layer').click()
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('keeps focus inside when the pressed button is disabled', async () => {
    const panel = await openDialog()
    document.getElementById('a').disabled = true
    await wrapper.setProps({ busy: true })
    await nextTick()
    expect(document.activeElement).toBe(panel)

    // From the panel itself Shift+Tab wraps inside instead of reaching the page behind.
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement.id).toBe('b')
  })
})
