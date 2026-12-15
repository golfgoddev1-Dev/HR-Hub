// Rebuilds the self-hosted Material Symbols subset from the 61 names in
// src/lib/icon-names.js. Needs network access; commit the downloaded font so
// builds and tests stay offline. The file lives under src/assets so Vite gives
// it a content hash: a new subset gets a new URL and never reuses a cached one.
//
// Run: node scripts/fetch-icon-subset.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { ICON_NAMES } from '../src/lib/icon-names.js'

const OUT = fileURLToPath(new URL('../src/assets/fonts/material-symbols-outlined.woff2', import.meta.url))
const sorted = [...ICON_NAMES].sort()
if (sorted.join(',') !== ICON_NAMES.join(',')) {
  throw new Error('ICON_NAMES must stay sorted: Google Fonts needs the names in order')
}

const url =
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1' +
  `&icon_names=${ICON_NAMES.join(',')}&display=swap`

// A browser user agent makes Google Fonts answer with woff2 instead of ttf.
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

const css = await (await fetch(url, { headers: { 'user-agent': UA } })).text()
const match = css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/)
if (!match) throw new Error('No font URL in the Google Fonts answer')

const font = Buffer.from(await (await fetch(match[1])).arrayBuffer())
if (font.subarray(0, 4).toString('ascii') !== 'wOF2') {
  throw new Error('The downloaded file is not a woff2 font')
}

writeFileSync(OUT, font)
console.log(`Wrote ${OUT} (${font.length} bytes, ${ICON_NAMES.length} icons)`)
