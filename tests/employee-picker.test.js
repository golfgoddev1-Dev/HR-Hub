// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import EmployeePicker from '../src/components/EmployeePicker.vue'

describe('the employee picker label', () => {
  it('names the search field, but never presses the change button', () => {
    const empty = mount(EmployeePicker, { props: { modelValue: null, label: 'พนักงาน' } })
    expect(empty.find('label').attributes('for')).toBe(empty.find('input').attributes('id'))
    empty.unmount()

    // A label tied to a button clicks it, which would clear the chosen person.
    const person = { id: 'e1', fullName: 'สมหญิง ตั้งใจ', employeeCode: 'E001' }
    const chosen = mount(EmployeePicker, { props: { modelValue: person, label: 'พนักงาน' } })
    expect(chosen.find('label').attributes('for')).toBeUndefined()
    expect(chosen.find('button.clear').attributes('aria-label')).toBe('เปลี่ยนพนักงาน')
    chosen.unmount()
  })
})
