// The app background's content plan, separated from the renderer.
//
// Everything the scene draws is described here as plain data and every per-frame
// transform is a pure function of that data and the clock, so the visual budget is
// testable without a GPU and the TresJS component stays declarative.
//
// The place is a quiet plaster courtyard: an arcade runs down both sides, still
// water between them mirrors it, and steps climb to a doorway with the sky behind.
// The mass stands at the edges and the centre stays pale and open, because the
// centre is where the panels with text sit. No lettering is ever drawn.
//
// Budgets come from src/lib/background-quality.js and are never exceeded here:
// every count below is read straight from the tier config.

export const PLASTER = Object.freeze({
  face: 0xffe0d6,
  reveal: 0xf6dfd0,
  step: 0xf4ddd3,
  hill: 0xe3c3e2,
  rock: 0xfff0e0,
  pad: 0x8d9c86,
  lotus: 0xf6d3dc,
  fog: 0xecd3df,
})
export const WATER_TINTS = Object.freeze({ near: 0x9d8598, far: 0xdcc3d3 })

// The sky from overhead (0) to the ground (1); the horizon is at 0.5.
export const SKY = Object.freeze([
  [0, '#8fb0ea'], [0.26, '#a9c1f1'], [0.4, '#cdcdf3'], [0.47, '#ecd3ea'], [0.5, '#f5dbe6'], [0.54, '#ecd3df'], [1, '#d9bccb'],
])

// The sun stands low on the right: every opening throws its own patch of light
// across the water and up the opposite wall.
export const SUN = Object.freeze({
  direction: Object.freeze([0.78, 0.36, 0.5]),
  colour: 0xffeedd,
  intensity: 3,
  shade: 0xe6d3ea,
  ambient: 2.1,
})

// Petals carry the three leave statuses the app already shows (approved green,
// pending amber, rejected red) in a soft version among the plaster pinks.
export const PETAL_TINTS = Object.freeze([
  0xe8b9ae, 0xf7ebe6, 0xcf9a8e, 0xf1d3ca, 0x7fa58c, 0xf0dedb, 0xd9a45f, 0xd8b4a8, 0xf7ebe6, 0xc4675c,
])

// World units. x is measured against the arcade's half-width, so a phone gets the
// same courtyard, only narrower.
export const WATER_Y = -3
export const WATER_SIZE = Object.freeze({ width: 70, depth: 76, z: -26 })
export const ARCADE = Object.freeze({
  bays: 6, pier: 1.3, opening: 3.5, spring: 3.3, height: 8.6, depth: 0.9, z: 3, halfWidth: 8,
})
// The wall across from the arcade: solid, with tall windows the sun falls through.
export const WINDOWS = Object.freeze([
  // The nearest one lets the sun reach the rocks.
  [-0.8, 2.2, 0.8, 7.7],
  [4.6, 6.8, 2.6, 7.7], [9.6, 10.9, 2.6, 5.4], [15.4, 17.6, 2.6, 7.7], [20.4, 21.7, 2.6, 5.4],
].map(Object.freeze))
export const GATE = Object.freeze({ width: 13, height: 9.5, opening: 4.6, spring: 4, depth: 1, z: -25 })
export const STEP = Object.freeze({ width: 7, rise: 0.3, run: 0.85 })
export const HILLS = Object.freeze([
  Object.freeze({ x: -33, y: -5.5, z: -16, sx: 17, sy: 6.6, sz: 28 }),
  Object.freeze({ x: 5, y: -6, z: -48, sx: 34, sy: 8, sz: 9 }),
])
export const ROCKS = Object.freeze([
  Object.freeze({ side: 0.68, z: 0.5, size: 1.25, turn: 0.4 }),
  Object.freeze({ side: -0.62, z: -5.5, size: 1.5, turn: 2.1 }),
  Object.freeze({ side: -0.36, z: -7.2, size: 0.75, turn: 4 }),
  Object.freeze({ side: 0.5, z: -17, size: 1.9, turn: 5.2 }),
])
export const PEARLS = Object.freeze([
  Object.freeze({ side: 0.66, lift: 1.5, z: -3.5, radius: 0.95 }),
  Object.freeze({ side: -0.7, lift: 1, z: -7, radius: 0.6 }),
  Object.freeze({ side: 0.42, lift: 1.6, z: -13, radius: 1.3 }),
])
export const PETAL_FALL = Object.freeze({ top: 6, bottom: WATER_Y })

// The camera and the depth of the field, in world units.
export const CAMERA = Object.freeze({ fov: 55, z: 11, y: 0.6, near: 0.1, far: 90 })
export const SCENE_DEPTH = 7
export const MAX_PARALLAX = 1.1
// How far the pointer turns the camera at the screen edge, in radians.
export const LOOK = Object.freeze({ yaw: 0.115, pitch: 0.035 })

/** Deterministic pseudo-random in [0, 1): the same tier always draws the same field. */
export function seeded(index) {
  const value = Math.sin(index * 12.9898 + 78.233) * 43758.5453
  return value - Math.floor(value)
}

/** Deterministic pseudo-random in [min, max). */
export function between(index, min, max) {
  return min + seeded(index) * (max - min)
}

function toLinear(channel) {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

/**
 * 0xRRGGBB to [r, g, b] in 0..1 in the renderer's linear working space. Vertex
 * colours are not converted by Three.js (a Color made from a hex is), so a raw
 * sRGB value would render washed out and grey.
 */
export function hexToRgb(hex) {
  return [
    toLinear(((hex >> 16) & 255) / 255),
    toLinear(((hex >> 8) & 255) / 255),
    toLinear((hex & 255) / 255),
  ]
}

/** Half the courtyard's width on this screen: the arcade frames the content box. */
export function courtyardHalf(field) {
  return Math.min(ARCADE.halfWidth, Math.max(2.4, field.width * 0.42))
}

/**
 * The outline of an arched wall as path steps: `bays` openings that reach the
 * ground, with a pier either side of each. The component feeds it to a Shape.
 */
export function archedWall({ bays, pier, opening, spring, height }) {
  const length = bays * opening + (bays + 1) * pier
  const arches = []
  for (let bay = bays - 1; bay >= 0; bay -= 1) {
    const from = pier + bay * (opening + pier)
    arches.push({ from, to: from + opening, center: from + opening / 2, spring, radius: opening / 2 })
  }
  return { length, height, arches }
}

/** Steps rise from the water to the doorway, one box each. */
export function stepField(config) {
  const steps = []
  for (let index = 0; index < config.stepCount; index += 1) {
    const rise = STEP.rise * (index + 1)
    steps.push({ y: rise / 2, height: rise, z: GATE.z + STEP.run * (config.stepCount - index) + 0.4 })
  }
  return steps
}

/** Petals drift down along the sides, clear of the text in the middle. */
export function petalField(config) {
  const petals = []
  for (let index = 0; index < config.petalCount; index += 1) {
    petals.push({
      side: (index % 2 ? 1 : -1) * between(index * 13 + 1, 0.45, 1.05),
      z: between(index * 17 + 2, -14, 3),
      phase: seeded(index * 19 + 3),
      speed: between(index * 23 + 4, 0.18, 0.42),
      sway: between(index * 29 + 5, 0, Math.PI * 2),
      scale: between(index * 31 + 6, 0.1, 0.2),
      tint: PETAL_TINTS[index % PETAL_TINTS.length],
    })
  }
  return petals
}

/** Lily pads in loose groups by the walls; every pad carries a flower. */
export function lotusField(config) {
  return Array.from({ length: config.lotusCount }, (_, index) => ({
    side: (index % 2 ? 1 : -1) * between(index * 73 + 1, 0.3, 0.62),
    z: between(index * 79 + 2, -9, 3.5),
    size: between(index * 83 + 3, 0.42, 0.72),
    turn: between(index * 89 + 4, 0, Math.PI * 2),
  }))
}

/** Paper butterflies circling at the sides; each one is two wing instances. */
export function butterflyField(config) {
  return Array.from({ length: config.butterflyCount }, (_, index) => ({
    side: (index % 2 ? 1 : -1) * between(index * 37 + 1, 0.35, 0.8),
    lift: between(index * 41 + 2, -0.6, 2.6),
    z: between(index * 43 + 3, -12, 1),
    phase: between(index * 47 + 4, 0, Math.PI * 2),
    pace: between(index * 53 + 5, 0.28, 0.5),
    scale: between(index * 59 + 6, 0.2, 0.36),
  }))
}

/** Drifting motes, one Points draw call. Positions are seeded and wrapped in place. */
export function dustField(config) {
  const count = Math.max(0, config.particleCount)
  const positions = new Float32Array(count * 3)
  const seeds = new Float32Array(count)

  for (let index = 0; index < count; index += 1) {
    positions[index * 3] = between(index * 59 + 3, -1, 1) * 11
    positions[index * 3 + 1] = between(index * 61 + 5, -1, 1) * 7
    positions[index * 3 + 2] = between(index * 67 + 7, -1, 0) * SCENE_DEPTH - 1
    seeds[index] = between(index * 71 + 11, 0, 1)
  }

  return { count, positions, seeds }
}

/**
 * The whole plan for one tier. `objectCount` and `particleCount` are what the tier
 * budget test compares against the config, so a tier can never quietly draw more
 * than it promised. `copies` is 2 where the
 * water reflects the courtyard, because everything solid is then drawn twice.
 */
export function scenePlan(config) {
  const drawn = config.waterCols > 0
  const copies = config.mirror ? 2 : 1
  const water = drawn ? { cols: config.waterCols, rows: config.waterRows } : null
  const steps = stepField(config)
  const hills = HILLS.slice(0, config.hillCount)
  const rocks = ROCKS.slice(0, config.rockCount)
  const lotus = lotusField(config)
  const pearls = PEARLS.slice(0, config.pearlCount)
  const petals = petalField(config)
  const butterflies = butterflyField(config)
  const dust = dustField(config)

  // Water, then the solid parts (two arcade walls and the doorway first), then the small ones.
  const objectCount = drawn
    ? 1 +
      (3 + steps.length + hills.length + rocks.length + pearls.length) * copies +
      lotus.length * 2 + petals.length + butterflies.length * 2
    : 0

  return {
    drawn, copies, water, steps, hills, rocks, lotus, pearls, petals, butterflies, dust,
    objectCount,
    particleCount: dust.count,
  }
}

// ---- Per-frame layout -------------------------------------------------------
// Pure functions of (plan, clock, field). They write into reusable arrays so a
// frame allocates nothing.

function slot(out, index) {
  if (!out[index]) out[index] = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1 }
  return out[index]
}

/** Ripples the water in place: only the plane's own z moves. */
export function rippleWater(positions, time) {
  for (let at = 0; at < positions.length; at += 3) {
    const x = positions[at]
    const y = positions[at + 1]
    positions[at + 2] =
      Math.sin(x * 0.55 + time * 0.5) * 0.05 + Math.sin(y * 0.8 - time * 0.65 + x * 0.2) * 0.06
  }
}

/** The water's gradient, darker near the viewer and one with the haze far away. */
export function tintWater(positions, colors) {
  const near = hexToRgb(WATER_TINTS.near)
  const far = hexToRgb(WATER_TINTS.far)
  for (let at = 0; at < positions.length; at += 3) {
    const mix = Math.min(1, Math.max(0, (positions[at + 1] + WATER_SIZE.depth / 2) / (WATER_SIZE.depth * 0.6)))
    for (let c = 0; c < 3; c += 1) colors[at + c] = near[c] + (far[c] - near[c]) * mix
  }
}

/** Pearls hover just over the water and turn. */
export function layoutPearls(plan, state, out) {
  for (const [index, pearl] of plan.pearls.entries()) {
    const target = slot(out, index)
    target.x = pearl.side * state.half
    target.y = WATER_Y + pearl.lift + Math.sin(state.time * 0.6 + index * 2) * 0.18
    target.z = pearl.z
    target.rx = state.time * 0.1
    target.ry = state.time * 0.16 + index
    target.scale = pearl.radius * state.fit
  }
  return plan.pearls.length
}

/** Petals fall, sway and wrap from the water back to the top. */
export function layoutPetals(plan, state, out) {
  const range = PETAL_FALL.top - PETAL_FALL.bottom
  for (const [index, petal] of plan.petals.entries()) {
    const target = slot(out, index)
    const fallen = (petal.phase * range + state.time * petal.speed) % range
    target.x = petal.side * state.half + Math.sin(state.time * 0.5 + petal.sway) * 0.35
    target.y = PETAL_FALL.top - fallen
    target.z = petal.z
    target.rx = state.time * 0.5 + petal.sway
    target.ry = state.time * 0.35
    target.rz = petal.sway
    target.scale = petal.scale
  }
  return plan.petals.length
}

/** Two wings per butterfly, facing where it flies. `mirror` is the left wing. */
export function layoutButterflies(plan, state, out) {
  for (const [index, fly] of plan.butterflies.entries()) {
    const t = state.time * fly.pace + fly.phase
    const heading = Math.atan2(Math.cos(t) * 1.8, 0 - Math.sin(t * 0.7) * 1.4)
    const flap = Math.sin(state.time * 13 + fly.phase * 5) * 0.75 + 0.35
    for (let wing = 0; wing < 2; wing += 1) {
      const target = slot(out, index * 2 + wing)
      target.x = fly.side * state.half + Math.sin(t) * 1.8
      target.y = fly.lift + Math.sin(t * 1.7) * 0.7
      target.z = fly.z + Math.cos(t * 0.7) * 2
      target.rx = -1.1
      target.ry = heading
      target.flap = flap
      target.mirror = wing === 1
      target.scale = fly.scale
    }
  }
  return plan.butterflies.length * 2
}

/** Dust drifts up and wraps at the edge of the field, in place. */
export function driftDust(plan, state) {
  const { time, field, tick = 1 / 60 } = state
  const pace = tick * 45
  const positions = plan.dust.positions
  const seeds = plan.dust.seeds
  const halfWidth = field.width / 2
  const halfHeight = field.height / 2

  for (let index = 0; index < plan.dust.count; index += 1) {
    const at = index * 3
    const speed = 0.16 + seeds[index] * 0.34
    positions[at + 1] += speed * 0.024 * pace
    if (positions[at + 1] > halfHeight + 1) positions[at + 1] = -halfHeight - 1
    positions[at] += Math.sin(time * 0.6 + seeds[index] * 6.28) * 0.007 * pace
    if (positions[at] > halfWidth + 1) positions[at] = -halfWidth - 1
    if (positions[at] < -halfWidth - 1) positions[at] = halfWidth + 1
  }

  return positions
}

// ---- Scene mood and camera shot per page ---------------------------------------
// The courtyard is one continuous place and every part of the app is a spot in it:
// a route change flies the camera there. Working pages then slow down, so little
// moves behind dense data.
export const SCENE_MOODS = Object.freeze({
  hero: Object.freeze({ speed: 1 }),
  quiet: Object.freeze({ speed: 0.4 }),
})

const HERO_PATHS = new Set(['/leave', '/hr', '/meeting/controller', '/meeting/controller/dashboard', '/admin'])

const cleanPath = (path) => String(path ?? '').replace(/\/+$/, '') || '/'

/** 'hero' for the landing pages, 'quiet' for every working page. */
export function sceneMood(path) {
  return HERO_PATHS.has(cleanPath(path)) ? 'hero' : 'quiet'
}

/**
 * Camera shots: [x, y, z, lookX, lookY, lookZ]. Both x are in courtyard halves, so
 * a phone gets the same shot; |x| stays under 0.7 to keep clear of the walls.
 */
export const SHOTS = Object.freeze({
  court: Object.freeze([0.34, 0.5, 10.5, -0.3, 0.5, -20]),
  water: Object.freeze([0, 3.4, 9, 0, -2.4, -12]),
  pearl: Object.freeze([-0.4, -1.2, 5, 0.6, -1, -7]),
  left: Object.freeze([0.55, 0.9, 7, -0.95, 0.4, -11]),
  right: Object.freeze([-0.55, 1.4, 5, 0.95, 0.4, -13]),
  gate: Object.freeze([0, 0.2, -5, 0, 1.4, -25]),
  lotus: Object.freeze([0.1, 1.6, 8, -0.7, -2.6, -4]),
  arch: Object.freeze([-0.6, 0.4, -3, 1.3, 0.8, -9]),
  above: Object.freeze([0.4, 4.6, 3, -0.2, -1.6, -20]),
  back: Object.freeze([0.5, -0.9, -9, -0.8, 1.8, -22]),
})

const SHOT_BY_PREFIX = [
  ['/leave/new', 'water'],
  ['/leave/calendar', 'left'],
  ['/leave/rules', 'back'],
  ['/leave/my-approvers', 'arch'],
  ['/leave/approvals/history', 'above'],
  ['/leave/approvals', 'gate'],
  ['/leave', 'court'],
  ['/hr/employees/import', 'above'],
  ['/hr/employees/password', 'back'],
  ['/hr/employees', 'right'],
  ['/hr/leave/holidays', 'lotus'],
  ['/hr/leave/settings', 'back'],
  ['/hr/leave/approvers', 'arch'],
  ['/hr/leave/backdated', 'water'],
  ['/hr/leave/certificates', 'pearl'],
  ['/hr/leave', 'gate'],
  ['/hr', 'left'],
  ['/meeting/controller/dashboard', 'court'],
  ['/meeting/controller/qr', 'gate'],
  ['/meeting/controller/roster', 'left'],
  ['/meeting/controller/registrants', 'water'],
  ['/meeting/controller/employees', 'arch'],
  ['/meeting/controller/backfill', 'above'],
  ['/meeting', 'right'],
  ['/admin', 'gate'],
]

/** The shot for a route. Pages of one section stand a step apart, so every move shows. */
export function sceneShot(path) {
  const clean = cleanPath(path)
  const name = SHOT_BY_PREFIX.find(([prefix]) => clean === prefix || clean.startsWith(`${prefix}/`))?.[1] ?? 'pearl'
  const shot = [...SHOTS[name]]
  if (HERO_PATHS.has(clean)) return shot
  let hash = 0
  for (const letter of clean) hash = (hash * 31 + letter.charCodeAt(0)) % 997
  shot[0] += (seeded(hash) - 0.5) * 0.14
  shot[2] += (seeded(hash + 1) - 0.5) * 3
  shot[3] += (seeded(hash + 2) - 0.5) * 0.4
  return shot
}

export const FLIGHT_SECONDS = 1.3
// From here on the camera has visibly stopped: the page may appear.
export const FLIGHT_LANDED = 0.85

/** Slow, fast, slow: the way the camera leaves one spot and settles on the next. */
export function flightEase(t) {
  if (t <= 0) return 0
  if (t >= 1) return 1
  return t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2
}

export function createFlight(shot) {
  return { from: [...shot], to: [...shot], live: [...shot], t: 1 }
}

/** Starts from wherever the camera is, so a second click mid-flight never jumps. */
export function startFlight(flight, shot) {
  flight.from = [...flight.live]
  flight.to = [...shot]
  flight.t = 0
}

/** Moves the flight on; returns how fast it goes, 0 to 1, for the lens. */
export function stepFlight(flight, step) {
  if (flight.t >= 1) return 0
  flight.t = Math.min(1, flight.t + step / FLIGHT_SECONDS)
  const k = flightEase(flight.t)
  for (let at = 0; at < flight.live.length; at += 1) {
    flight.live[at] = flight.from[at] + (flight.to[at] - flight.from[at]) * k
  }
  if (flight.t === 1) flight.live = [...flight.to]
  return Math.sin(Math.PI * flight.t) ** 2
}

/** Eases one value of `state` onto a goal like a damped spring: soft start, soft stop, at any frame rate. */
export function follow(state, value, velocity, goal, stiffness, step) {
  const off = state[value] - goal
  const pull = (state[velocity] + stiffness * off) * step
  const fade = Math.exp(-stiffness * step)
  state[velocity] = (state[velocity] - stiffness * pull) * fade
  state[value] = goal + (off + pull) * fade
}

/** The live shot plus a slow drift and a lean towards the pointer. */
export function cameraDrift(state, camera) {
  const { elapsed, pointer, strength, shot, half } = state
  camera.position.x = shot[0] * half + Math.sin(elapsed * 0.15) * strength * 0.5 + pointer.x * strength * 0.3
  // Never under the water line.
  camera.position.y = Math.max(
    WATER_Y + 0.7,
    shot[1] + Math.cos(elapsed * 0.12) * 0.25 - pointer.y * strength * 0.15
  )
  camera.position.z = shot[2]
  // The head turns with the pointer, so near and far slide across the screen together.
  const dx = shot[3] * half - camera.position.x
  const dz = shot[5] - camera.position.z
  const turn = pointer.x * LOOK.yaw
  camera.lookAt(
    camera.position.x + dx * Math.cos(turn) - dz * Math.sin(turn),
    shot[4] - pointer.y * LOOK.pitch * Math.hypot(dx, dz),
    camera.position.z + dx * Math.sin(turn) + dz * Math.cos(turn)
  )
}
