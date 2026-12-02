import { describe, expect, it } from 'vitest'
import { readSource } from './helpers/read-source.js'

describe('RegisterPage device fingerprint', () => {
  const source = readSource('src/pages/RegisterPage.vue')

  it('computes a SHA-256 fingerprint with Web Crypto', () => {
    expect(source).toMatch(/crypto\.subtle\.digest\(\s*['"]SHA-256['"]/)
  })

  it('sends deviceFingerprint in the submit body', () => {
    expect(source).toMatch(/deviceFingerprint:\s*deviceFingerprint\.value/)
  })

  it('blocks submit until the fingerprint is ready', () => {
    expect(source).toMatch(/if\s*\(!deviceFingerprint\.value\)\s*return false/)
  })

  it('shows a message when the fingerprint cannot be computed', () => {
    expect(source).toMatch(/fingerprintError/)
    expect(source).toMatch(/class="error-text"/)
  })

  it('catches a crypto.subtle failure and sets fingerprintError without a blank fingerprint', () => {
    expect(source).toMatch(/catch\s*\{\s*fingerprintError\.value\s*=\s*true\s*\}/)
  })

  it('computes the fingerprint independently of loadContext in onMounted', () => {
    expect(source).toMatch(/onMounted\(\(\)\s*=>\s*\{\s*loadContext\(\)\s*;?\s*computeDeviceFingerprint\(\)\s*\}\)/)
  })

  it('binds the fingerprint-unavailable message to fingerprintError with role alert', () => {
    expect(source).toMatch(/<p v-if="fingerprintError" class="error-text" role="alert">/)
  })

  it('never logs the fingerprint or its raw inputs to the console', () => {
    expect(source).not.toMatch(/console\.(log|warn|error|info|debug)\([^)]*(deviceFingerprint|userAgent|canvasSignature|navigator\.)/)
  })

  it('does not use canvas for the fingerprint', () => {
    expect(source).not.toMatch(/toDataURL/)
    expect(source).not.toMatch(/canvasSignature/)
    expect(source).not.toMatch(/getContext\(['"]2d['"]\)/)
  })

  it('pins the screen size to a sorted min/max form so rotation does not change it', () => {
    expect(source).toMatch(/\$\{Math\.min\(screen\.width,\s*screen\.height\)\}x\$\{Math\.max\(screen\.width,\s*screen\.height\)\}/)
    expect(source).not.toMatch(/\$\{screen\.width\}x\$\{screen\.height\}/)
  })
})
