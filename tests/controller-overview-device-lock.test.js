import { describe, expect, it } from 'vitest'
import { readSource } from './helpers/read-source.js'

describe('ControllerOverviewPage device locks', () => {
  const source = readSource('src/pages/ControllerOverviewPage.vue')

  it('loads locked devices per meeting type', () => {
    expect(source).toMatch(/\/api\/meeting\/overview\/locks\?code=\$\{code\}/)
  })

  it('unlocks a device through the controller-only route', () => {
    expect(source).toMatch(/\/api\/meeting\/device-lock\/unlock/)
    expect(source).toMatch(/method:\s*'POST'/)
  })

  it('removes an unlocked device from its list', () => {
    expect(source).toMatch(/filter\(\(i(?:tem)?\)\s*=>\s*i(?:tem)?\.lockId\s*!==\s*lockId\)/)
  })

  it('never requests or renders a fingerprint', () => {
    expect(source).not.toMatch(/fingerprint/i)
  })

  it('gates the shown count on loaded, not on items.length before load', () => {
    // The row label must not read locks.<code>.items.length directly without
    // checking `loaded` first - otherwise it shows "0" before the list ever loads.
    expect(source).toMatch(/locks\.sup\.loaded/)
    expect(source).toMatch(/locks\.monthly\.loaded/)
  })

  it('resets the locks state alongside pending on overview refresh', () => {
    expect(source).toMatch(/resetLocks|resetPending\s*\([^)]*\)[^}]*locks/s)
  })

  it('keeps the loaded list visible when an unlock fails', () => {
    // The unlock error must not sit in the same v-else-if chain as the list,
    // or a failed unlock would hide the still-loaded items.
    expect(source).toMatch(/unlockError|lock\.error[^"]*v-if/)
  })

  it('disables the unlock button while its own request is in flight', () => {
    expect(source).toMatch(/:loading="lock\.unlocking"/)
  })

  it('uses lock.lockId as the list key', () => {
    expect(source).toMatch(/:key="lock\.lockId"/)
  })
})
