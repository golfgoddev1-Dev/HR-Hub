// The icon font must reach the browser under a content-hashed /assets URL, so
// a new subset can never reuse an old cached file. The source file sits in
// src/assets (not public/fonts with a fixed name), and a real Vite build proves
// the emitted name and the CSS URL it is referenced by.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

describe('icon font asset', () => {
  it('keeps only the Sarabun TTF files in public/fonts', () => {
    const publicFonts = readdirSync(join(ROOT, 'public/fonts'))

    expect(publicFonts.filter((name) => /\.(?:woff2?|ttf|otf)$/i.test(name)).sort()).toEqual([
      'Sarabun-Bold.ttf',
      'Sarabun-Regular.ttf',
    ])
  })

  it('emits the font under a content-hashed /assets name', async () => {
    const result = await build({
      root: ROOT,
      logLevel: 'silent',
      build: { write: false },
    })
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output)

    const font = outputs.find((item) => /^assets\/material-symbols-outlined-[\w-]{8}\.woff2$/.test(item.fileName))
    expect(font, 'hashed icon font in the build output').toBeTruthy()
    expect(font.source.subarray(0, 4).toString('ascii')).toBe('wOF2')

    const css = outputs.find((item) => item.type === 'asset' && /^assets\/index-[\w-]{8}\.css$/.test(item.fileName))
    expect(css, 'entry CSS in the build output').toBeTruthy()
    // Vite rewrites the relative url() to the hashed public path under /assets.
    expect(String(css.source)).toContain(`url(/assets/${font.fileName.slice('assets/'.length)})`)
  }, 60_000)
})
