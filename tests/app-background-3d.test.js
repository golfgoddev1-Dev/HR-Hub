// @vitest-environment happy-dom
// The app-wide background, after the move to TresJS, plus the GSAP motion helper.
//
// Three layers are covered here:
//   1. the tier policy in src/lib/background-quality.js (pure, no renderer);
//   2. the scene plan in src/lib/background-scene.js (pure: every budget, every
//      transform, the courtyard and the tints);
//   3. the components, with @tresjs/core mocked so no GPU is involved: the shell
//      must mount a canvas only for a tier that draws, publish the CSS tier, fall
//      back to the gradient on failure, and unregister its loop hook on unmount.
//
// Disposal itself is TresJS's: TresCanvas's renderer manager calls
// renderer.dispose() and forceContextLoss(), and disposeObject3D() releases every
// geometry and material in the scene. What this file can and does check is that we
// never take that job back (no `new WebGLRenderer`; the only manual render calls are
// the water and lens passes in src/lib, which own nothing but their targets) and that
// our own listeners and loop hook are released. The browser audit confirms the
// canvas leaves the document on unmount.
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BENCHMARK,
  GLASS,
  QUALITY_TIERS,
  SURFACE_OPACITY,
  createBenchmark,
  deviceHints,
  initialTier,
} from '../src/lib/background-quality.js'
import {
  ARCADE,
  FLIGHT_SECONDS,
  PETAL_FALL,
  PETAL_TINTS,
  SCENE_DEPTH,
  SCENE_MOODS,
  WATER_Y,
  archedWall,
  LOOK,
  cameraDrift,
  follow,
  courtyardHalf,
  driftDust,
  createFlight,
  hexToRgb,
  layoutPearls,
  layoutPetals,
  layoutButterflies,
  rippleWater,
  sceneMood,
  scenePlan,
  sceneShot,
  startFlight,
  stepFlight,
} from '../src/lib/background-scene.js'
import { PerspectiveCamera, ShaderLib } from 'three'
import { createFlow } from '../src/lib/water-flow.js'
import { createWater } from '../src/lib/water-pass.js'
import { countUp, fadeRoute, installUiMotion } from '../src/lib/motion.js'
import AppBackground3D from '../src/components/AppBackground3D.vue'

import { readSource } from './helpers/read-source.js'

// What the mocked TresJS saw: the props it was handed, the loop hooks it was
// given, and how many of those hooks were released.
// The shell reads the current route to fade a page in; a stub route keeps this
// file free of the whole app router.
const routerMock = vi.hoisted(() => ({ route: null, leave: null, settle: null, stopped: 0 }))
vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  routerMock.route = reactive({ path: '/leave' })
  return {
    useRoute: () => routerMock.route,
    useRouter: () => ({
      beforeResolve: (guard) => {
        routerMock.leave = guard
        return () => {
          routerMock.stopped += 1
        }
      },
      afterEach: (hook) => {
        routerMock.settle = hook
        return () => {
          routerMock.stopped += 1
        }
      },
    }),
  }
})

const tresMock = vi.hoisted(() => ({ canvases: [], loopHooks: [], released: 0, renders: [] }))

vi.mock('@tresjs/core', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    TresCanvas: defineComponent({
      name: 'TresCanvas',
      inheritAttrs: false,
      props: {
        alpha: { type: Boolean, default: false },
        clearAlpha: { type: Number, default: 1 },
        antialias: { type: Boolean, default: true },
        dpr: { type: [Number, Array], default: 1 },
        shadows: { type: Boolean, default: false },
        fpsLimit: { type: Number, default: 0 },
        powerPreference: { type: String, default: 'default' },
        windowSize: { type: Boolean, default: false },
        preserveDrawingBuffer: { type: Boolean, default: false },
      },
      emits: ['error', 'ready'],
      setup(props, { slots }) {
        tresMock.canvases.push({ ...props, dpr: JSON.parse(JSON.stringify(props.dpr)) })
        return () => h('div', { class: 'tres-canvas-stub', 'data-tres-stub': '' }, slots.default?.() ?? [])
      },
    }),
    useLoop: () => ({
      onBeforeRender: (fn) => {
        tresMock.loopHooks.push(fn)
        return {
          off: () => {
            tresMock.released += 1
            const at = tresMock.loopHooks.indexOf(fn)
            if (at >= 0) tresMock.loopHooks.splice(at, 1)
          },
        }
      },
      render: (fn) => tresMock.renders.push(fn),
      onRender: () => ({ off: () => {} }),
      stop: () => {},
      start: () => {},
    }),
    useTres: () => ({ renderer: { shadowMap: {} }, scene: { value: null }, camera: { value: null } }),
  }
})

const BACKGROUND_SOURCE = readSource('src/components/AppBackground3D.vue')
const BACKDROP_SOURCE = readSource('src/components/background/TresBackdrop.vue')
const SCENE_SOURCE = readSource('src/components/background/TresBackdropScene.vue')
const PLAN_SOURCE = readSource('src/lib/background-scene.js')
const MOTION_SOURCE = readSource('src/lib/motion.js')
const LAYOUT_SOURCE = readSource('src/components/AppLayout.vue')
const ROUTER_SOURCE = readSource('src/router.js')
const INDEX_SOURCE = readSource('index.html')
const STYLES_SOURCE = readSource('src/styles.css')
const DOCK_SOURCE = readSource('src/components/AppDock.vue')
const PROFILE_SOURCE = readSource('src/pages/ProfilePage.vue')
const MY_APPROVERS_SOURCE = readSource('src/pages/MyApproversPage.vue')
const ADMIN_SOURCE = readSource('src/pages/AdminPage.vue')
const ADMIN_PERMISSIONS_SOURCE = readSource('src/pages/AdminPermissionsPage.vue')
const CALENDAR_SOURCE = readSource('src/components/LeaveCalendarView.vue')

const VEIL_OPACITY = 0

function styleBlock(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`\\n\\s*${escaped}\\s*\\{([\\s\\S]*?)\\n\\s*\\}`).exec(source)
  return match ? match[1] : ''
}

function luminance(hex) {
  const channels = hex
    .replace('#', '')
    .match(/.{2}/g)
    .map((part) => parseInt(part, 16) / 255)
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  )
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(foreground, background) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

/** The value of one custom property in a stylesheet. */
function cssVar(source, name) {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(source)
  return match ? match[1].trim() : ''
}

/** The alpha of an `rgba(255, 255, 255, a)` value, or null. */
function whiteAlpha(value) {
  const match = /rgba\(\s*255,\s*255,\s*255,\s*([\d.]+)\s*\)/.exec(String(value))
  return match ? Number(match[1]) : null
}

/** A white tint at `alpha` over a backdrop colour: what a glass panel shows. */
function glassOver(backdropHex, alpha) {
  const base = backdropHex
    .replace('#', '')
    .match(/.{2}/g)
    .map((part) => parseInt(part, 16))
  const mixed = base.map((channel) => Math.round(255 * alpha + channel * (1 - alpha)))
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

beforeEach(() => {
  tresMock.canvases.length = 0
  tresMock.loopHooks.length = 0
  tresMock.released = 0
  // The shell defers its scene to the first idle moment. Run that callback at
  // once here, so the mount tests do not wait on a real idle period; the
  // deferral itself is covered by tests/after-first-paint.test.js.
  vi.stubGlobal('requestIdleCallback', (callback) => {
    callback()
    return 1
  })
  vi.stubGlobal('cancelIdleCallback', () => {})
  // Report the paint entry as already present, so the shell schedules its scene
  // at once instead of waiting for a real first-contentful-paint.
  vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{ name: 'first-contentful-paint' }])
})

enableAutoUnmount(afterEach)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('the TresJS scene plan', () => {
  it('keeps every tier inside its object and particle budget', () => {
    for (const name of ['high', 'medium', 'low']) {
      const config = QUALITY_TIERS[name]
      const plan = scenePlan(config)
      expect(plan.objectCount, name).toBeLessThanOrEqual(config.objectCount)
      expect(plan.particleCount, name).toBeLessThanOrEqual(300)
      expect(plan.particleCount, name).toBe(config.particleCount)
      expect(plan.objectCount, name).toBeGreaterThan(0)
    }
    expect(scenePlan(QUALITY_TIERS.static).objectCount).toBe(0)
    expect(scenePlan(QUALITY_TIERS.static).particleCount).toBe(0)
  })

  it('builds an arcade whose openings reach the ground and never overlap', () => {
    const wall = archedWall(ARCADE)
    expect(wall.arches).toHaveLength(ARCADE.bays)
    // Right to left, so the outline closes along the ground; a pier between each.
    for (const [index, arch] of wall.arches.entries()) {
      expect(arch.to - arch.from).toBeCloseTo(ARCADE.opening)
      expect(arch.spring + arch.radius).toBeLessThan(wall.height)
      const next = wall.arches[index + 1]
      if (next) expect(arch.from - next.to).toBeCloseTo(ARCADE.pier)
    }
    expect(wall.length - wall.arches[0].to).toBeCloseTo(ARCADE.pier)
    expect(wall.arches.at(-1).from).toBeCloseTo(ARCADE.pier)
  })

  it('draws the status colours on the petals, and never any text', () => {
    // The three leave statuses the app uses, among the plaster pinks.
    for (const tint of [0x7fa58c, 0xd9a45f, 0xc4675c]) expect(PETAL_TINTS).toContain(tint)
    const plan = scenePlan(QUALITY_TIERS.high)
    expect(plan.petals).toHaveLength(QUALITY_TIERS.high.petalCount)
    // They fall along the sides, clear of the text in the middle.
    for (const petal of plan.petals) expect(Math.abs(petal.side)).toBeGreaterThanOrEqual(0.45)

    // Shapes only: no lettering is ever built.
    for (const source of [PLAN_SOURCE, SCENE_SOURCE, BACKDROP_SOURCE]) {
      expect(source).not.toContain('TextGeometry')
      expect(source).not.toContain('FontLoader')
      expect(source).not.toContain('troika')
    }
  })

  it('drops the heavy parts on the lower tiers and keeps the lowest flat and small', () => {
    const high = scenePlan(QUALITY_TIERS.high)
    const medium = scenePlan(QUALITY_TIERS.medium)
    const low = scenePlan(QUALITY_TIERS.low)
    // Low draws no reflection.
    expect([high.copies, medium.copies, low.copies]).toEqual([2, 2, 1])
    expect(low.petals.length).toBeLessThan(medium.petals.length)
    expect(medium.petals.length).toBeLessThan(high.petals.length)
    expect(low.steps.length).toBeLessThan(high.steps.length)
    expect(low.hills).toHaveLength(0)
    expect(low.lotus).toHaveLength(0)
    expect(low.rocks.length).toBeLessThan(high.rocks.length)
  })

  it('moves everything with transforms and attribute writes only', () => {
    const plan = scenePlan(QUALITY_TIERS.high)
    for (const time of [0, 3.25, 400]) {
      const state = { time, half: 8, fit: 1 }
      const petals = []
      expect(layoutPetals(plan, state, petals)).toBe(plan.petals.length)
      for (const petal of petals) {
        expect(Object.keys(petal).sort()).toEqual(['rx', 'ry', 'rz', 'scale', 'x', 'y', 'z'])
        for (const value of Object.values(petal)) expect(Number.isFinite(value)).toBe(true)
        // A petal wraps at the water instead of falling through it.
        expect(petal.y).toBeGreaterThanOrEqual(PETAL_FALL.bottom)
        expect(petal.y).toBeLessThanOrEqual(PETAL_FALL.top)
      }
    }
  })

  it('ripples the water in place', () => {
    const positions = new Float32Array([-3, 2, 0, 0, 0, 0, 4, -6, 0])
    rippleWater(positions, 2.5)
    for (const [index, value] of [-3, 2, null, 0, 0, null, 4, -6, null].entries()) {
      if (value === null) expect(Math.abs(positions[index])).toBeLessThan(0.12)
      else expect(positions[index]).toBe(value)
    }
  })

  it('keeps every pearl, rock and lotus on or above the water, inside the walls', () => {
    const out = []
    const plan = scenePlan(QUALITY_TIERS.high)
    expect(layoutPearls(plan, { time: 7.5, half: 8, fit: 1 }, out)).toBe(plan.pearls.length)
    for (const pearl of out) expect(pearl.y - pearl.scale).toBeGreaterThan(WATER_Y - 0.4)
    for (const thing of [...plan.rocks, ...plan.lotus]) expect(Math.abs(thing.side)).toBeLessThan(0.75)
  })

  it('converts palette colours to the renderer linear space and fits the courtyard to the screen', () => {
    // sRGB mid-grey is darker once linear; black and white are unchanged.
    expect(hexToRgb(0xffffff)).toEqual([1, 1, 1])
    expect(hexToRgb(0x000000)).toEqual([0, 0, 0])
    expect(hexToRgb(0x808080)[0]).toBeCloseTo(0.2158, 3)
    expect(courtyardHalf({ width: 40 })).toBe(ARCADE.halfWidth)
    // A narrow phone brings the walls in, but never closes the courtyard.
    expect(courtyardHalf({ width: 5.3 })).toBe(2.4)
  })

  it('gives each butterfly two mirrored wings that flap together', () => {
    const plan = scenePlan(QUALITY_TIERS.high)
    const wings = []
    expect(layoutButterflies(plan, { time: 3, half: 8 }, wings)).toBe(plan.butterflies.length * 2)
    expect(wings[0].x).toBe(wings[1].x)
    expect(wings[0].flap).toBe(wings[1].flap)
    expect([wings[0].mirror, wings[1].mirror]).toEqual([false, true])
    expect(scenePlan(QUALITY_TIERS.low).butterflies).toHaveLength(0)
  })

  it('wraps the dust inside the field instead of letting it drift away', () => {
    const plan = scenePlan(QUALITY_TIERS.medium)
    const field = { width: 20, height: 12 }
    const state = { time: 0, field, pointer: { x: 0, y: 0 } }
    for (let step = 0; step < 400; step += 1) {
      state.time = step * 0.05
      driftDust(plan, state)
    }
    for (let index = 0; index < plan.dust.count; index += 1) {
      expect(Math.abs(plan.dust.positions[index * 3])).toBeLessThanOrEqual(field.width / 2 + 1.001)
      expect(Math.abs(plan.dust.positions[index * 3 + 1])).toBeLessThanOrEqual(field.height / 2 + 1.001)
      expect(plan.dust.positions[index * 3 + 2]).toBeLessThan(0)
    }
    expect(SCENE_DEPTH).toBeGreaterThan(0)
  })

  it('frames the landing pages as hero and every working page as quiet', () => {
    for (const path of ['/leave', '/hr', '/hr/', '/meeting/controller', '/meeting/controller/dashboard', '/admin']) {
      expect(sceneMood(path)).toBe('hero')
    }
    for (const path of ['/leave/approvals', '/hr/leave', '/hr/employees/42', '/profile', '/', '', undefined]) {
      expect(sceneMood(path)).toBe('quiet')
    }
  })

  it('gives every part of the app its own camera spot, clear of the walls', () => {
    const paths = ['/leave', '/leave/request', '/leave/approvals', '/hr', '/meeting/controller', '/profile']
    const shots = paths.map((path) => sceneShot(path).join())
    expect(new Set(shots).size).toBe(paths.length)
    for (const path of [...paths, '/hr/leave', '/hr/employees/manage', '/meeting/controller/qr', '/admin/audit', '', undefined]) {
      const shot = sceneShot(path)
      expect(shot.every(Number.isFinite), path).toBe(true)
      expect(Math.abs(shot[0]), path).toBeLessThan(0.7)
      expect(shot[1], path).toBeGreaterThan(WATER_Y + 0.7)
    }
    // Two pages of one section stand a step apart, and a page never moves by itself.
    expect(sceneShot('/hr/leave')).not.toEqual(sceneShot('/hr/leave/holidays'))
    expect(sceneShot('/hr/leave')).toEqual(sceneShot('/hr/leave/'))
    expect(SCENE_MOODS.quiet.speed).toBeLessThan(SCENE_MOODS.hero.speed)
  })

  it('flies between spots without a jump, also when interrupted, and lands exactly', () => {
    const flight = createFlight(sceneShot('/leave'))
    expect(stepFlight(flight, 1 / 60)).toBe(0)
    startFlight(flight, sceneShot('/hr'))
    const fly = (frames) => {
      for (let frame = 0; frame < frames; frame += 1) {
        const before = [...flight.live]
        const rush = stepFlight(flight, 1 / 60)
        expect(rush).toBeGreaterThanOrEqual(0)
        expect(rush).toBeLessThanOrEqual(1)
        flight.live.forEach((value, at) => expect(Math.abs(value - before[at])).toBeLessThan(1.5))
      }
    }
    fly(40)
    startFlight(flight, sceneShot('/profile'))
    fly(Math.ceil(FLIGHT_SECONDS * 60) + 1)
    expect(flight.live).toEqual(sceneShot('/profile'))
  })

  it('keeps the camera above the water wherever the pointer is', () => {
    const camera = { position: { x: 0, y: 0, z: 0 }, lookAt: vi.fn() }
    cameraDrift({ elapsed: 0, pointer: { x: 0, y: 1 }, strength: 5, shot: [0, WATER_Y, 5, 0, 0, -10], half: 8 }, camera)
    expect(camera.position.y).toBeCloseTo(WATER_Y + 0.7)
    expect(camera.position.z).toBe(5)
  })

  it('turns the camera towards the pointer, so near and far move together', () => {
    const look = (x, y) => {
      let at = null
      const camera = { position: { x: 0, y: 0, z: 0 }, lookAt: (...to) => (at = to) }
      cameraDrift({ elapsed: 0, pointer: { x, y }, strength: 1, shot: [0, 0, 10, 0, 0, -10], half: 8 }, camera)
      return Math.atan2(at[0] - camera.position.x, camera.position.z - at[2])
    }
    // Most of the turn survives the small step sideways that goes with it.
    expect(look(1, 0)).toBeGreaterThan(LOOK.yaw * 0.8)
    expect(look(-1, 0)).toBeLessThan(-LOOK.yaw * 0.8)
  })

  it('eases like a spring: soft start, no overshoot, the same at any frame rate', () => {
    const run = (rate) => {
      const at = { x: 0, v: 0 }
      const path = []
      for (let frame = 0; frame < rate; frame += 1) {
        follow(at, 'x', 'v', 1, 4.2, 1 / rate)
        path.push(at.x)
      }
      return path
    }
    const path = run(60)
    expect(path[0]).toBeLessThan(path[1] - path[0])
    expect(Math.max(...path)).toBeLessThan(1)
    expect(path.at(-1)).toBeGreaterThan(0.9)
    expect(run(144).at(-1)).toBeCloseTo(path.at(-1), 6)
  })

  it('simulates the water only while it moves, and never reads what it is drawing', () => {
    const flow = createFlow()
    let into = null
    let draws = 0
    const renderer = {
      setRenderTarget: (target) => (into = target),
      render(screen) {
        draws += 1
        const { uField, uPressure } = screen.children[0].material.uniforms
        expect(uField.value).not.toBe(into.texture)
        if (screen.children[0].material.uniforms.uTick === undefined) expect(uPressure.value).not.toBe(into.texture)
      },
    }
    const step = () => flow.step(renderer, { x: 0, z: 10 }, { x: 0, z: -1 }, 0.05)
    step()
    expect(draws).toBe(0)
    flow.push({ from: { x: 0, z: 0 }, to: { x: 1, z: 0 }, dx: 2, dz: 0, radius: 1 })
    step()
    expect(draws).toBe(10)
    expect(into).toBeNull()
    expect(flow.uniforms.uFlowAwake.value).toBe(1)
    for (let frame = 0; frame < 160; frame += 1) step()
    expect(flow.uniforms.uFlowAwake.value).toBe(0)
    const asleep = draws
    step()
    expect(draws).toBe(asleep)
    flow.dispose()
  })

  it('drags the water only where the pointer crosses it', () => {
    const material = {}
    const water = createWater(material, null)
    const { vertexShader, fragmentShader } = ShaderLib.lambert
    const shader = { uniforms: {}, vertexShader, fragmentShader }
    material.onBeforeCompile(shader)
    // Every anchor the shader edits rely on is still in three's own source.
    expect(shader.vertexShader).toContain('vPool = (modelMatrix')
    expect(shader.fragmentShader).toContain('uniform sampler2D uFlow;')
    expect(shader.fragmentShader).toContain('waterCarried(vPool.xz)')

    const view = new PerspectiveCamera(55, 1.6, 0.1, 90)
    view.position.set(0, 1, 10)
    view.updateMatrixWorld()
    const at = (x, y, inside = true) => water.stir(view, { targetX: x, targetY: y, inside }, 1 / 60)
    // It appears, then rests while the camera flies past.
    for (let frame = 0; frame < 60; frame += 1) {
      view.position.x = frame * 0.2
      view.updateMatrixWorld()
      expect(at(0.4, 0.6)).toBeNull()
    }
    // Leaving and coming back somewhere else is not a stroke either.
    expect(at(0, 0, false)).toBeNull()
    expect(at(-0.4, -0.6)).toBeNull()
    // Above the horizon there is no water.
    for (let frame = 0; frame < 20; frame += 1) expect(at(0.4, -0.6)).toBeNull()

    at(0, 0, false)
    at(-0.4, 0.6)
    let stroke = null
    for (let frame = 0; frame < 6; frame += 1) stroke = at(0.4, 0.6)
    expect(stroke.dx).toBeGreaterThan(0.5)
    expect(stroke.to.x).toBeGreaterThan(stroke.from.x)
    // However fast the hand, the water keeps a natural pace.
    expect(Math.hypot(stroke.dx, stroke.dz)).toBeLessThan(0.6 / 0.13)
    water.dispose()
  })

  it('draws nothing at all when the tier is static', () => {
    const plan = scenePlan(QUALITY_TIERS.static)
    expect(plan.drawn).toBe(false)
    for (const part of ['steps', 'hills', 'pearls', 'petals']) expect(plan[part], part).toHaveLength(0)
    expect(plan.water).toBeNull()
    expect(plan.dust.count).toBe(0)
  })
})

describe('the TresJS components', () => {
  it('declares the scene with TresJS components, never with its own renderer', () => {
    expect(BACKDROP_SOURCE).toContain("import { TresCanvas } from '@tresjs/core'")
    expect(SCENE_SOURCE).toContain('useLoop')
    expect(SCENE_SOURCE).toContain('<TresInstancedMesh')
    expect(SCENE_SOURCE).toContain('<TresPoints')
    expect(SCENE_SOURCE).toContain('<TresPerspectiveCamera')
    expect(SCENE_SOURCE).toContain('<TresAmbientLight')
    expect(SCENE_SOURCE).toContain('<TresDirectionalLight')

    // TresJS owns renderer, scene, camera and loop: we never build them by hand,
    // which is what keeps a second renderer out of the app.
    for (const source of [BACKGROUND_SOURCE, BACKDROP_SOURCE, SCENE_SOURCE]) {
      expect(source).not.toContain('new WebGLRenderer')
      expect(source).not.toContain('renderer.render(')
      expect(source).not.toContain('new Scene(')
      expect(source).not.toContain('requestAnimationFrame(tick)')
      expect(source).not.toContain('three/examples')
    }
    // One engine: the only 3D import is three itself.
    expect(BACKDROP_SOURCE).not.toMatch(/from ['"]three\//)
    expect(SCENE_SOURCE).not.toMatch(/from ['"]three\//)
  })

  it('takes the canvas settings from the tier budget', () => {
    expect(BACKDROP_SOURCE).toContain(':fps-limit="config.targetFps"')
    expect(BACKDROP_SOURCE).toContain(':shadows="config.shadows"')
    expect(BACKDROP_SOURCE).toContain(':dpr="dpr"')
    expect(BACKDROP_SOURCE).toContain(':clear-alpha="0"')
    expect(BACKDROP_SOURCE).toContain(':antialias="config.material !== \'basic\'"')

    // The shell clamps the device pixel ratio with the tier cap, and low goes
    // below 1 on purpose.
    const shell = readSource('src/components/AppBackground3D.vue')
    expect(shell).toContain('pixelRatioCap')
    expect(shell).toContain('cap < 1 ? [cap, cap] : [1, cap]')
    for (const name of ['high', 'medium', 'low']) {
      expect(QUALITY_TIERS[name].shadows).toBe(name === 'high' || name === 'medium')
      expect(QUALITY_TIERS[name].postProcessing).toBe(name === 'high')
    }
  })

  it('never lets the canvas swallow a click or a touch scroll', () => {
    const canvas = styleBlock(BACKDROP_SOURCE, '.app-background-tres')
    expect(canvas).toContain('pointer-events: none !important')
    expect(canvas).toContain('position: fixed !important')
    expect(canvas).toContain('z-index: 0')
  })
})

const SHELL_SOURCE_FOR_MOOD = readSource('src/components/AppBackground3D.vue')

describe('the background shell', () => {
  /** Mounts the shell and waits for the lazily imported canvas component. */
  async function mountShell() {
    const wrapper = mount(AppBackground3D, {
      attachTo: document.body,
      global: {
        // TresJS registers these through its plugin; the canvas is mocked here, so
        // the elements are stubbed instead of resolved.
        stubs: {
          TresPerspectiveCamera: true,
          TresAmbientLight: true,
          TresDirectionalLight: true,
          TresInstancedMesh: true,
          TresPoints: true,
        },
      },
    })
    for (let pass = 0; pass < 4; pass += 1) {
      await vi.dynamicImportSettled()
      await flushPromises()
    }
    return wrapper
  }

  it('mounts a TresJS canvas for a tier that draws, and none for static', async () => {
    const wrapper = await mountShell()

    expect(wrapper.find('[data-app-background]').exists()).toBe(true)
    expect(tresMock.canvases.length).toBeGreaterThan(0)
    expect(tresMock.loopHooks.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('waits for the first paint before mounting the scene', async () => {
    const observers = []
    class FakeObserver {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
    }
    const idle = []
    vi.stubGlobal('PerformanceObserver', FakeObserver)
    vi.stubGlobal('requestIdleCallback', (callback) => {
      idle.push(callback)
      return 1
    })
    performance.getEntriesByName.mockReturnValue([])

    const wrapper = mount(AppBackground3D, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.find('[data-app-background]').exists()).toBe(true)
    expect(tresMock.canvases).toHaveLength(0)
    expect(observers).toHaveLength(1)

    observers[0].callback({ getEntries: () => [{ name: 'first-contentful-paint' }] })
    await flushPromises()
    expect(idle).toHaveLength(1)
    expect(tresMock.canvases).toHaveLength(0)

    idle[0]()
    for (let pass = 0; pass < 4; pass += 1) {
      await vi.dynamicImportSettled()
      await flushPromises()
    }
    expect(tresMock.canvases.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('holds the new page back until the camera arrives, and never for good', async () => {
    const wrapper = await mountShell()
    const flying = () => 'sceneFlying' in document.documentElement.dataset
    const go = async (path) => {
      routerMock.route.path = path
      await flushPromises()
    }
    // No canvas yet: a page is never kept waiting for one.
    await go('/profile')
    expect(flying()).toBe(false)

    const canvas = wrapper.findComponent({ name: 'TresCanvas' }).vm
    canvas.$emit('ready')
    await go('/leave/calendar')
    expect(flying()).toBe(true)
    // The scene itself reports the arrival, late in the flight and not before.
    const fly = (seconds) => {
      for (let time = 0; time < seconds; time += 0.05) {
        try {
          tresMock.loopHooks[0]({ delta: 0.05 })
        } catch (error) {
          // A stub mesh cannot be drawn on; the flight has already moved by then.
          if (!/is not a function/.test(error.message)) throw error
        }
      }
    }
    fly(0.7)
    expect(flying()).toBe(true)
    fly(0.7)
    expect(flying()).toBe(false)

    // The camera never reports: the timer lets the page in.
    vi.useFakeTimers()
    await go('/leave')
    expect(flying()).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(flying()).toBe(false)
    await go('/profile')
    vi.useRealTimers()

    // Leaving the shell mid-flight clears it too, and drops the router hooks.
    expect(flying()).toBe(true)
    const stopped = routerMock.stopped
    wrapper.unmount()
    expect(flying()).toBe(false)
    expect(routerMock.stopped).toBe(stopped + 2)
    routerMock.route.path = '/leave'
  })

  it('fades the old page before the route changes, and only then', async () => {
    const wrapper = await mountShell()
    const page = document.createElement('div')
    page.className = 'app-layout-inner'
    page.innerHTML = '<main></main>'
    document.body.append(page)
    const cancel = vi.fn()
    const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel }))
    page.firstChild.animate = animate
    await routerMock.leave({ path: '/profile' }, { path: '/leave' })
    expect(animate).not.toHaveBeenCalled()
    wrapper.findComponent({ name: 'TresCanvas' }).vm.$emit('ready')
    await routerMock.leave({ path: '/leave' }, { path: '/leave' })
    expect(animate).not.toHaveBeenCalled()
    await routerMock.leave({ path: '/profile' }, { path: '/leave' })
    expect(animate).toHaveBeenCalledTimes(1)
    // A cancelled navigation keeps this page, so the fade must be taken back.
    expect(cancel).not.toHaveBeenCalled()
    routerMock.settle()
    expect(cancel).toHaveBeenCalledTimes(1)
    page.remove()
    wrapper.unmount()
  })

  it('ignores the warm-up and a hidden tab, and still drops a device that is really slow', async () => {
    const wrapper = await mountShell()
    const frames = []
    vi.stubGlobal('requestAnimationFrame', (fn) => frames.push(fn))
    let now = 1000
    const run = (count, gap) => {
      for (let turn = 0; turn < count; turn += 1) {
        now += gap
        frames.splice(0).forEach((fn) => fn(now))
      }
    }
    const tier = () => wrapper.find('[data-app-background]').attributes('data-tier')
    const start = tier()
    wrapper.findComponent({ name: 'TresCanvas' }).vm.$emit('ready')
    run(1, 16)
    run(7, 200) // compiling shaders
    run(8, 16)
    run(1, 30000) // the tab was hidden
    run(20, 16)
    await flushPromises()
    expect(tier()).toBe(start)
    run(80, 50)
    await flushPromises()
    expect(tier()).not.toBe(start)
    wrapper.unmount()
  })

  it('hands the scene the mood of the current route', () => {
    expect(SHELL_SOURCE_FOR_MOOD).toContain(':path="route?.path"')
    // The scene module stays out of the shell chunk, so a static visitor never loads it.
    expect(SHELL_SOURCE_FOR_MOOD).not.toMatch(/^import .*background-scene/m)
    const backdrop = readSource('src/components/background/TresBackdrop.vue')
    expect(backdrop).toContain('sceneMood(props.path)')
    expect(backdrop).toContain(':mood="mood"')
  })

  it('publishes the tier for the CSS and removes it on unmount', async () => {
    const wrapper = mount(AppBackground3D, { attachTo: document.body })
    await flushPromises()
    expect(document.documentElement.dataset.bgTier).toBeTruthy()
    wrapper.unmount()
    expect(document.documentElement.dataset.bgTier).toBeUndefined()
  })

  it('releases its loop hook and its motion listeners on unmount', async () => {
    const wrapper = await mountShell()
    expect(tresMock.loopHooks.length).toBe(1)
    wrapper.unmount()
    expect(tresMock.loopHooks).toHaveLength(0)
    expect(tresMock.released).toBe(1)
  })
})

describe('the GSAP motion helper', () => {
  function stubMotionEnvironment() {
    vi.stubGlobal('matchMedia', (query) => ({
      media: query,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }))
  }

  /** No first paint yet: a fake observer reports it and idle runs at once. */
  function stubPaintGate() {
    const observers = []
    class FakeObserver {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('PerformanceObserver', FakeObserver)
    vi.stubGlobal('requestIdleCallback', (callback) => {
      callback()
      return 1
    })
    vi.stubGlobal('cancelIdleCallback', () => {})
    performance.getEntriesByName.mockReturnValue([])
    return observers
  }

  it('imports GSAP dynamically and nothing else', () => {
    expect(MOTION_SOURCE).toContain("import('gsap')")
    expect(MOTION_SOURCE).not.toMatch(/^import .*['"]gsap['"]/m)
    // Core only: no plugin import at all.
    expect(MOTION_SOURCE).not.toContain('gsap/ScrollTrigger')
    expect(MOTION_SOURCE).not.toContain('gsap/CustomEase')
    expect(MOTION_SOURCE).not.toContain('registerPlugin')
    // It must never be part of the entry bundle: only the lazy shell and pages
    // import it.
    expect(LAYOUT_SOURCE).not.toContain('motion.js')
    expect(BACKGROUND_SOURCE).toContain("from '../lib/motion.js'")
  })

  it('animates transform and opacity only, never a layout property', () => {
    for (const match of MOTION_SOURCE.matchAll(/^\s*(width|height|top|left|right|bottom|margin|padding|fontSize|gap):/gm)) {
      throw new Error(`motion.js animates the layout property ${match[1]}`)
    }
    // The tween targets are transform/opacity only.
    const keys = [...MOTION_SOURCE.matchAll(/^\s{6,}([a-zA-Z]+):/gm)].map((match) => match[1])
    for (const key of keys) {
      expect(['scale', 'y', 'opacity', 'rotationX', 'rotationY', 'transformPerspective', 'value', 'duration', 'ease', 'overwrite', 'onUpdate', 'onComplete', 'clearProps'], key).toContain(key)
    }
  })

  it('jumps to the final state for a reduced-motion visitor, at once', async () => {
    vi.stubGlobal('matchMedia', (query) => ({
      media: query,
      matches: String(query).includes('prefers-reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }))

    const element = document.createElement('span')
    document.body.appendChild(element)
    await countUp(element, 42)
    expect(element.textContent).toBe('42')

    const card = document.createElement('div')
    document.body.appendChild(card)
    const release = await installUiMotion(document)
    // No listeners were installed, and the cleanup is still safe to call.
    expect(typeof release).toBe('function')
    release()

    await fadeRoute(card)
    expect(card.style.transform ?? '').toBe('')
    expect(card.style.opacity ?? '').toBe('')
  })

  it('loads no GSAP and installs no listener on the static tier', async () => {
    vi.stubGlobal('matchMedia', (query) => ({
      media: query,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }))

    const addListener = vi.spyOn(document, 'addEventListener')
    const release = await installUiMotion(document, 'static')
    expect(typeof release).toBe('function')
    expect(addListener).not.toHaveBeenCalled()
    release()
    addListener.mockRestore()
  })

  it('paints the number at once on the static tier, without loading GSAP', async () => {
    vi.stubGlobal('matchMedia', (query) => ({
      media: query,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }))
    document.documentElement.dataset.bgTier = 'static'

    const element = document.createElement('span')
    document.body.appendChild(element)
    const pending = countUp(element, 42)
    // Painted before any import could resolve: the GSAP path is not taken.
    expect(element.textContent).toBe('42')
    expect(await pending).toBe(42)

    delete document.documentElement.dataset.bgTier
  })

  it('lets only the newest call paint, so a stale zero never wins', async () => {
    stubMotionEnvironment()
    delete document.documentElement.dataset.bgTier
    const element = document.createElement('span')
    document.body.appendChild(element)
    const stale = countUp(element, 5, { durationMs: 40 })
    const current = countUp(element, 3, { durationMs: 0 })
    await Promise.all([stale, current])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(element.textContent).toBe('3')
  })

  it('waits for the first paint before loading GSAP', async () => {
    stubMotionEnvironment()
    delete document.documentElement.dataset.bgTier
    // No first-contentful-paint entry yet: the page is still painting.
    performance.getEntriesByName.mockReturnValue([])
    const observers = []
    class FakeObserver {
      constructor(callback) {
        this.callback = callback
        observers.push(this)
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('PerformanceObserver', FakeObserver)
    const idle = []
    vi.stubGlobal('requestIdleCallback', (callback) => {
      idle.push(callback)
      return 1
    })
    vi.stubGlobal('cancelIdleCallback', () => {})

    const element = document.createElement('span')
    element.textContent = '0'
    document.body.appendChild(element)
    const pending = countUp(element, 9, { durationMs: 0 })
    await flushPromises()
    // Still waiting for the paint: nothing changed and no idle step ran.
    expect(element.textContent).toBe('0')
    expect(observers).toHaveLength(1)
    expect(idle).toHaveLength(0)

    observers[0].callback({ getEntries: () => [{ name: 'first-contentful-paint' }] })
    await flushPromises()
    expect(idle).toHaveLength(1)
    idle[0]()
    expect(await pending).toBe(9)
    expect(element.textContent).toBe('9')
  })

  it('keeps the shown count after the wait instead of flashing to zero', async () => {
    stubMotionEnvironment()
    delete document.documentElement.dataset.bgTier
    const observers = stubPaintGate()

    const element = document.createElement('span')
    const seen = []
    let text = '9'
    Object.defineProperty(element, 'textContent', {
      get: () => text,
      set: (value) => {
        seen.push(String(value))
        text = String(value)
      },
    })
    document.body.appendChild(element)

    const pending = countUp(element, 9)
    observers[0].callback({ getEntries: () => [{ name: 'first-contentful-paint' }] })
    expect(await pending).toBe(9)
    expect(element.textContent).toBe('9')
    expect(seen).not.toContain('0')
  })

  it('still paints the number when GSAP cannot load', async () => {
    stubMotionEnvironment()

    const element = document.createElement('span')
    document.body.appendChild(element)
    const value = await countUp(element, 7, { durationMs: 0 })
    expect(value).toBe(7)
    expect(element.textContent).toBe('7')
  })
})

describe('tier constants', () => {
  it('declares the three budgets and the static fallback', () => {
    // The tier budget from the brief: 120 / 60 / 24 objects, 300 / 120 / 40
    // particles, 1.5 / 1.0 / 0.75 pixel ratio, 95 / 95 / 32 fps limits.
    expect(QUALITY_TIERS.high.objectCount).toBe(120)
    expect(QUALITY_TIERS.high.particleCount).toBe(300 - 40)
    expect(QUALITY_TIERS.high.pixelRatioCap).toBe(1.5)
    expect(QUALITY_TIERS.high.targetFps).toBe(95)

    expect(QUALITY_TIERS.medium.objectCount).toBe(60)
    expect(QUALITY_TIERS.medium.particleCount).toBe(120)
    expect(QUALITY_TIERS.medium.pixelRatioCap).toBe(1)
    expect(QUALITY_TIERS.medium.targetFps).toBe(95)

    expect(QUALITY_TIERS.low.objectCount).toBe(24)
    expect(QUALITY_TIERS.low.particleCount).toBe(32)
    expect(QUALITY_TIERS.low.pixelRatioCap).toBe(0.75)
    expect(QUALITY_TIERS.low.targetFps).toBe(32)

    expect(QUALITY_TIERS.static.objectCount).toBe(0)
    expect(QUALITY_TIERS.static.particleCount).toBe(0)
    expect(QUALITY_TIERS.static.targetFps).toBe(0)
  })

  it('never puts more than the budget in the scene', () => {
    for (const name of ['high', 'medium', 'low', 'static']) {
      const tier = QUALITY_TIERS[name]
      expect(tier.particleCount, name).toBeLessThanOrEqual(
        { high: 300, medium: 120, low: 40, static: 0 }[name]
      )
      expect(tier.glassBlur, name).toBeLessThanOrEqual(QUALITY_TIERS.high.glassBlur)
    }
    expect(QUALITY_TIERS.high.particleCount).toBeLessThanOrEqual(300)
    expect(QUALITY_TIERS.medium.particleCount).toBeLessThanOrEqual(120)
    expect(QUALITY_TIERS.low.particleCount).toBeLessThanOrEqual(40)
  })

  it('builds every scene part out of the budget, never beyond it', () => {
    for (const name of ['high', 'medium', 'low']) {
      const tier = QUALITY_TIERS[name]
      const plan = scenePlan(tier)
      expect(plan.objectCount, name).toBeLessThanOrEqual(tier.objectCount)
      expect(plan.objectCount, name).toBe(
        // The water, then the solid parts (two walls and the doorway first), which the
        // reflection draws a second time, then the small ones.
        1 +
          (3 + tier.stepCount + tier.hillCount + tier.rockCount + tier.pearlCount) * (tier.mirror ? 2 : 1) +
          tier.lotusCount * 2 +
          tier.petalCount +
          tier.butterflyCount * 2
      )
    }
  })

  it('keeps the lowest 3D tier on flat Basic material', () => {
    expect(QUALITY_TIERS.low.material).toBe('basic')
    expect(QUALITY_TIERS.low.mirror).toBe(false)
  })

  it('casts shadows and reflects in the water down to medium, and draws the lens at high only', () => {
    for (const name of ['high', 'medium', 'low', 'static']) {
      const full = name === 'high' || name === 'medium'
      expect(QUALITY_TIERS[name].shadows, name).toBe(full)
      expect(QUALITY_TIERS[name].mirror, name).toBe(full)
      expect(QUALITY_TIERS[name].postProcessing, name).toBe(name === 'high')
    }
  })

  it('uses MeshStandardMaterial only at high', () => {
    expect(QUALITY_TIERS.high.material).toBe('standard')
    expect(QUALITY_TIERS.medium.material).toBe('lambert')
    expect(QUALITY_TIERS.low.material).toBe('basic')
  })

  it('follows the mouse on every tier that draws', () => {
    for (const name of ['high', 'medium', 'low', 'static']) {
      expect(QUALITY_TIERS[name].mouseParallax, name).toBe(name !== 'static')
    }
  })
})

describe('tier selection from device hints', () => {
  it('starts at high on an ordinary desktop', () => {
    expect(initialTier({ deviceMemory: 8, hardwareConcurrency: 8, coarsePointer: false })).toBe(
      'high'
    )
    expect(initialTier({})).toBe('high')
  })

  it('starts at medium for 4 GB, 4 cores or a coarse pointer', () => {
    expect(initialTier({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe('medium')
    expect(initialTier({ deviceMemory: 0.5, hardwareConcurrency: 8 })).toBe('medium')
    expect(initialTier({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe('medium')
    expect(initialTier({ deviceMemory: 8, hardwareConcurrency: 2 })).toBe('medium')
    expect(initialTier({ deviceMemory: 8, hardwareConcurrency: 8, coarsePointer: true })).toBe(
      'medium'
    )
  })

  it('never starts at high on a coarse pointer', () => {
    expect(initialTier({ coarsePointer: true, deviceMemory: 16, hardwareConcurrency: 16 })).toBe(
      'medium'
    )
  })

  it('starts static for reduced motion', () => {
    expect(initialTier({ reducedMotion: true, deviceMemory: 16, hardwareConcurrency: 16 })).toBe(
      'static'
    )
  })

  it('reads the hints from a window object', () => {
    const hints = deviceHints({
      navigator: { deviceMemory: 2, hardwareConcurrency: 4 },
      matchMedia: (query) => ({
        matches: query.includes('pointer: coarse'),
      }),
    })
    expect(hints).toMatchObject({
      deviceMemory: 2,
      hardwareConcurrency: 4,
      coarsePointer: true,
      finePointer: false,
    })
    expect(initialTier(hints)).toBe('medium')
  })
})

describe('benchmark', () => {
  it('uses the documented thresholds and a 60-frame window', () => {
    expect(BENCHMARK).toEqual({
      frames: 60,
      dropAboveMs: 24,
      raiseBelowMs: 14,
      staticAboveMs: 40,
      warmupMs: 1500,
    })
  })

  it('measures only after the canvas is ready and its warm-up has passed', () => {
    expect(BACKDROP_SOURCE).toContain("@ready=\"emit('ready')\"")
    expect(BACKGROUND_SOURCE).toContain('@ready="onReady"')
    expect(BACKGROUND_SOURCE).toContain('warmUntil = now + BENCHMARK.warmupMs')
    // Nothing else starts it, so page loading can never be mistaken for a slow device.
    expect(BACKGROUND_SOURCE.match(/startProbe/g)).toHaveLength(2)
  })

  it('does nothing before the window is full', () => {
    const meter = createBenchmark('high')
    for (let index = 0; index < BENCHMARK.frames - 1; index += 1) {
      expect(meter.push(40).decided).toBe(false)
    }
    expect(meter.tier).toBe('high')
  })

  it('drops exactly one tier when the window is slow, then never raises back', () => {
    const meter = createBenchmark('high')
    let verdict = null
    for (let index = 0; index < BENCHMARK.frames; index += 1) verdict = meter.push(30)
    expect(verdict.decided).toBe(true)
    expect(meter.tier).toBe('medium')

    // The next window is fast, but the session already dropped once.
    for (let index = 0; index < BENCHMARK.frames; index += 1) verdict = meter.push(5)
    expect(meter.tier).toBe('medium')
    expect(verdict.decided).toBe(false)
    expect(meter.dropped).toBe(true)
  })

  it('forgives one long hitch in an otherwise fast window', () => {
    const meter = createBenchmark('high')
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(index === 20 ? 900 : 16.7)
    expect(meter.tier).toBe('high')
    expect(meter.done).toBe(true)
  })

  it('walks high -> medium -> low while every window stays slow', () => {
    const meter = createBenchmark('high')
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(30)
    expect(meter.tier).toBe('medium')
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(30)
    expect(meter.tier).toBe('low')
  })

  it('keeps low when low is merely between 24 and 40 ms', () => {
    const meter = createBenchmark('low')
    let verdict = null
    for (let index = 0; index < BENCHMARK.frames; index += 1) verdict = meter.push(30)
    expect(meter.tier).toBe('low')
    expect(verdict.decided).toBe(false)
    expect(verdict.done).toBe(true)
  })

  it('gives up on WebGL above 40 ms at low', () => {
    const meter = createBenchmark('low')
    let verdict = null
    for (let index = 0; index < BENCHMARK.frames; index += 1) verdict = meter.push(45)
    expect(verdict.decided).toBe(true)
    expect(meter.tier).toBe('static')
    expect(meter.done).toBe(true)
  })

  it('raises one tier on a fast, fine-pointer device that started low', () => {
    const meter = createBenchmark('low')
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(9)
    expect(meter.tier).toBe('medium')
    // A second fast window is not another raise.
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(9)
    expect(meter.tier).toBe('medium')
    expect(meter.done).toBe(true)
  })

  it('never raises on a coarse pointer', () => {
    const meter = createBenchmark('medium', { coarsePointer: true })
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(9)
    expect(meter.tier).toBe('medium')
  })

  it('is already finished when it starts static', () => {
    const meter = createBenchmark('static')
    expect(meter.done).toBe(true)
    expect(meter.push(5).decided).toBe(false)
  })

  it('ignores unusable samples', () => {
    const meter = createBenchmark('high')
    for (let index = 0; index < BENCHMARK.frames; index += 1) meter.push(Number.NaN)
    expect(meter.tier).toBe('high')
    expect(meter.done).toBe(false)
  })
})

describe('layer contract', () => {
  it('is aria-hidden, fixed, click-through and under the content box', () => {
    expect(BACKGROUND_SOURCE).toContain('aria-hidden="true"')
    expect(BACKGROUND_SOURCE).toMatch(/\.app-background \{[\s\S]*?position: fixed;/)
    expect(BACKGROUND_SOURCE).toMatch(/\.app-background \{[\s\S]*?pointer-events: none;/)
    expect(BACKGROUND_SOURCE).toMatch(/\.app-background \{[\s\S]*?z-index: 0;/)
    // The content box above it.
    expect(LAYOUT_SOURCE).toMatch(/\.app-layout-inner \{[\s\S]*?z-index: 1;/)
  })

  it('imports TresJS and Three.js only behind a lazy boundary', () => {
    // The shell is the lazy chunk; it loads the canvas component on demand, so a
    // static tier never downloads TresJS at all.
    expect(BACKGROUND_SOURCE).toContain("defineAsyncComponent(() => import('./background/TresBackdrop.vue'))")
    expect(BACKGROUND_SOURCE).toContain("import { fadeRoute, installUiMotion } from '../lib/motion.js'")
    // One engine: the scene takes three itself, and TresJS renders it.
    expect(SCENE_SOURCE).toMatch(/from 'three'/)
    expect(BACKDROP_SOURCE).toContain("from '@tresjs/core'")
    // Nothing in the entry chain imports the scene, Three.js or TresJS.
    expect(LAYOUT_SOURCE).not.toContain('@tresjs/core')
    expect(LAYOUT_SOURCE).not.toContain("from 'three'")
    expect(LAYOUT_SOURCE).not.toContain('gsap')
  })

  it('is mounted by the signed-in layout only, as its own lazy chunk', () => {
    expect(LAYOUT_SOURCE).toContain("defineAsyncComponent(() => import('./AppBackground3D.vue'))")
    expect(LAYOUT_SOURCE.indexOf('<AppBackground />')).toBeLessThan(
      LAYOUT_SOURCE.indexOf('<div class="app-layout-inner">')
    )
    // No public or signed-out page can reach it.
    for (const file of [
      'src/pages/LoginPage.vue',
      'src/pages/SetPinPage.vue',
      'src/pages/ChangePinPage.vue',
      'src/pages/PendingPage.vue',
      'src/pages/RegisterPage.vue',
      'src/pages/ApproveLinkPage.vue',
    ]) {
      const source = readSource(file)
      expect(source, file).not.toContain('AppBackground3D')
      expect(source, file).not.toContain("from 'three'")
    }
    // The signed-out routes are not under the shell that renders the layout.
    const shellStart = ROUTER_SOURCE.indexOf('component: RoleShell')
    for (const path of ["'/login'", "'/pending'", "'/set-pin'", "'/approve'"]) {
      expect(ROUTER_SOURCE.indexOf(path)).toBeLessThan(shellStart)
    }
  })

  it('leaves the Vuetify layer-order declaration untouched', () => {
    expect(INDEX_SOURCE).toContain(
      '@layer vuetify-core, vuetify-components, vuetify-overrides, vuetify-utilities, vuetify-final;'
    )
    expect(BACKGROUND_SOURCE).not.toContain('@layer')
  })
})

describe('the scene is the visible backdrop', () => {
  it('paints no veil over the canvas, only still grain', () => {
    // The old slate-50 veil hid the scene; readability now comes from the glass.
    expect(BACKGROUND_SOURCE).not.toContain('app-background-veil')
    expect(BACKGROUND_SOURCE).not.toContain('veilStyle')
    expect(BACKGROUND_SOURCE).not.toContain('VEIL_OPACITY')

    const template = BACKGROUND_SOURCE.slice(BACKGROUND_SOURCE.indexOf('<template>'))
    // The canvas is TresJS's now, mounted through the lazy component.
    expect(template).toContain('<TresBackdrop')
    expect(template).not.toContain('<span')
    expect(BACKGROUND_SOURCE).not.toContain('app-background-sweep')
    // The grain is still and click-through.
    const grain = styleBlock(BACKGROUND_SOURCE, '.app-background-grain')
    expect(grain).toContain('pointer-events: none')
    expect(grain).not.toContain('animation')
  })

  it('keeps the palette in the scene plan, over a flat pink fallback', () => {
    // Plaster pinks plus the three leave-status colours. The palette
    // lives in the scene plan now, not in the component.
    expect(BACKGROUND_SOURCE).toContain('#f0dedb 46%')
    const palette = readSource('src/lib/background-scene.js')
    expect(palette).toContain('0x7fa58c')
    expect(palette).toContain('0xd9a45f')
    expect(palette).toContain('0xc4675c')
    expect(palette).toContain('PETAL_TINTS')
    // Shapes only: the scene never draws lettering.
    expect(BACKGROUND_SOURCE).not.toContain('TextGeometry')
    expect(BACKGROUND_SOURCE).not.toContain('FontLoader')
  })

  it('renders the courtyard, the water, the pearls, the petals and the dust through TresJS', () => {
    // The scene's objects are TresJS elements driven by the plan, so the counts
    // come from background-scene.js rather than from a hand-built scene graph.
    expect(SCENE_SOURCE).toContain(':args="[side < 0 ? arcadeGeometry : windowGeometry, wallMaterials]"')
    expect(SCENE_SOURCE).toContain(':args="[gateGeometry, wallMaterials]"')
    expect(SCENE_SOURCE).toContain('water.render(renderer, scene.value, camera.value, waterRef.value, clock, tick)')
    expect(SCENE_SOURCE).toContain(':args="[boulderGeometry, boulderMaterial]"')
    expect(SCENE_SOURCE).toContain(':args="[flowerGeometry, flowerMaterial, plan.lotus.length]"')
    expect(SCENE_SOURCE).toContain(':args="[waterGeometry, waterMaterial]"')
    expect(SCENE_SOURCE).toContain(':args="[pearlGeometry, pearlMaterial, plan.pearls.length]"')
    expect(SCENE_SOURCE).toContain(':args="[petalGeometry, petalMaterial, plan.petals.length]"')
    expect(SCENE_SOURCE).toContain(':args="[dustGeometry, dustMaterial]"')
    // Everything it allocates is handed to TresJS, which disposes the scene graph
    // on unmount, and the loop hook is released by our own cleanup.
    expect(SCENE_SOURCE).toContain('stopLoop.off()')
    // Textures are not part of the scene graph, so the scene disposes its own.
    for (const own of ['sky', 'plaster', 'grit', 'turf', 'mote', 'ripples', 'water', 'lens']) {
      expect(SCENE_SOURCE, own).toContain(`${own}?.dispose()`)
    }
  })

  it('sits below the content box, the dock, the sheet and dialogs', () => {
    const host = styleBlock(BACKGROUND_SOURCE, '.app-background')
    expect(host).toContain('position: fixed')
    expect(host).toContain('z-index: 0')
    expect(host).toContain('pointer-events: none')

    expect(styleBlock(LAYOUT_SOURCE, '.app-layout-inner')).toContain('z-index: 1')
    expect(LAYOUT_SOURCE).toMatch(/position: relative;\s*\n\s*z-index: 1;/)
    // The dock is above the content box, and the phone sheet above the dock.
    expect(Number(styleBlock(DOCK_SOURCE, '.dock').match(/z-index: (\d+)/)[1])).toBeGreaterThan(1)
    expect(
      Number(styleBlock(DOCK_SOURCE, '.dock-sheet-layer').match(/z-index: (\d+)/)[1])
    ).toBeGreaterThan(40)
    // Dialogs are teleported out of the shell by Vuetify, so no page z-index
    // can put one under the canvas.
    expect(BACKGROUND_SOURCE).not.toContain('v-overlay')
  })
})

describe('glass panels', () => {
  const blur = Number(cssVar(STYLES_SOURCE, '--glass-blur').replace('px', ''))
  const tint = whiteAlpha(cssVar(STYLES_SOURCE, '--glass-tint'))
  const tintStrong = whiteAlpha(cssVar(STYLES_SOURCE, '--glass-tint-strong'))

  it('frosts between 14 and 20px, 8px on medium and low, and none on static', () => {
    expect(blur).toBeGreaterThanOrEqual(GLASS.blurMin)
    expect(blur).toBeLessThanOrEqual(GLASS.blurMax)
    expect(QUALITY_TIERS.high.glassBlur).toBe(blur)
    expect(QUALITY_TIERS.medium.glassBlur).toBe(GLASS.reducedBlur)
    expect(QUALITY_TIERS.low.glassBlur).toBe(GLASS.reducedBlur)
    expect(QUALITY_TIERS.static.glassBlur).toBe(0)

    // The tier reaches the stylesheet through data-bg-tier on <html>.
    expect(STYLES_SOURCE).toContain(":root[data-bg-tier='medium'],")
    expect(STYLES_SOURCE).toContain(":root[data-bg-tier='low'] { --glass-blur: 8px; }")
    expect(STYLES_SOURCE).toMatch(/--glass-blur: 8px/)
    expect(STYLES_SOURCE).toContain('--glass-filter: blur(var(--glass-blur)) saturate(1.1)')
    expect(STYLES_SOURCE).toContain(":root[data-bg-tier='static'] {")
    expect(STYLES_SOURCE).toContain('--glass-filter: none')
    expect(BACKGROUND_SOURCE).toContain('document.documentElement.dataset.bgTier = value')
  })

  it('keeps every tint inside the allowed band', () => {
    expect(tint).toBeGreaterThanOrEqual(GLASS.tintMin)
    expect(tint).toBeLessThanOrEqual(GLASS.tintMax)
    expect(tintStrong).toBeGreaterThanOrEqual(tint)
    expect(tintStrong).toBeLessThanOrEqual(GLASS.tintMax)
    expect(SURFACE_OPACITY).toBe(GLASS.tintMin)

    // Static has no blur, so it leans on an even more solid tint.
    const staticBlock = STYLES_SOURCE.slice(STYLES_SOURCE.indexOf(":root[data-bg-tier='static']"))
    const staticTint = whiteAlpha(cssVar(staticBlock, '--glass-tint'))
    expect(staticTint).toBeGreaterThan(tint)
  })

  it('gives every text panel the same recipe and never frosts text itself', () => {
    const recipe = STYLES_SOURCE.slice(STYLES_SOURCE.indexOf('background-color: var(--glass-tint) !important'))
    expect(recipe).toContain('border: 1px solid var(--glass-border) !important')
    expect(recipe).toContain('box-shadow: var(--glass-shadow) !important')
    expect(recipe).toContain('-webkit-backdrop-filter: var(--glass-filter) !important')
    expect(recipe).toContain('backdrop-filter: var(--glass-filter) !important')

    // The recipe list is containers only: no inline text class is frosted.
    const list = STYLES_SOURCE.slice(
      STYLES_SOURCE.indexOf('/* One glass recipe'),
      STYLES_SOURCE.indexOf('background-color: var(--glass-tint) !important')
    )
    for (const textClass of ['.title', '.sub', '.label', '.value', '.badge', '.code', '.detail']) {
      expect(list, textClass).not.toContain(textClass)
    }
  })

  it('frosts the dock and the dialogs; the phone bar is solid ink', () => {
    const dock = styleBlock(DOCK_SOURCE, '.dock')
    expect(dock).toContain('backdrop-filter: var(--glass-filter')
    expect(dock).toContain('var(--paper-glass-strong')
    expect(DOCK_SOURCE).toMatch(/\.dock-tabs \{[^}]*background: var\(--ink\);/)
    expect(styleBlock(DOCK_SOURCE, '.dock-sheet')).toContain('background: var(--paper-raised)')
    expect(STYLES_SOURCE).toContain('.v-overlay__content > .v-card')
  })

  it('leaves the shell transparent so the scene shows between panels', () => {
    const shell = styleBlock(LAYOUT_SOURCE, '.app-layout')
    expect(shell).toContain('background: transparent')
    expect(shell).not.toContain('#f3f6f5')
  })
})

describe('motion', () => {
  const keyframeBlocks = [
    ...[...STYLES_SOURCE.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]),
    ...[...BACKGROUND_SOURCE.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]),
  ]

  it('animates transform and opacity only, never a layout property', () => {
    // One left: the panel entrance. The rest is GSAP.
    expect(keyframeBlocks.length).toBeGreaterThanOrEqual(1)
    for (const block of keyframeBlocks) {
      for (const match of block.matchAll(/([a-z-]+)\s*:/g)) {
        expect(['transform', 'opacity'], match[1]).toContain(match[1])
      }
    }
    for (const match of STYLES_SOURCE.matchAll(/transition:\s*([^;]+);/g)) {
      expect(match[1]).not.toMatch(
        /\b(width|height|top|left|right|bottom|margin|padding|font-size|gap)\b/
      )
    }
  })

  it('staggers the page sections and fades the route change', () => {
    // The entrance is CSS so it exists with no JavaScript at all...
    expect(STYLES_SOURCE).toContain('.app-layout-inner > main > * {')
    // The stagger and the duration come from the shared motion tokens, which
    // tests/motion-system.test.js pins to 40ms and 440ms.
    expect(STYLES_SOURCE).toContain(':nth-child(3) { animation-delay: calc(var(--motion-stagger) * 2); }')
    expect(STYLES_SOURCE).toContain(':nth-child(n + 7) { animation-delay: calc(var(--motion-stagger) * 6); }')
    expect(STYLES_SOURCE).not.toMatch(/animation:[^;]*both/)
    // ...and the route change is GSAP's, on transform and opacity only.
    expect(MOTION_SOURCE).toContain('export async function fadeRoute')
    expect(MOTION_SOURCE).toContain('y: ENTRANCE.rise')
    expect(MOTION_SOURCE).toContain('opacity: ENTRANCE.opacityFrom')
  })

  it('turns every bit of motion off for a reduced-motion visitor', () => {
    const gate = STYLES_SOURCE.indexOf('@media (prefers-reduced-motion: no-preference)')
    expect(gate).toBeGreaterThan(0)
    expect(STYLES_SOURCE.indexOf('animation: panel-rise')).toBeGreaterThan(gate)
    // The helper returns before it touches GSAP when motion is reduced.
    expect(MOTION_SOURCE).toContain('if (reduced())')
    expect(MOTION_SOURCE).toContain('prefersReducedMotion')
    // The layer itself has no CSS motion to switch off.
    expect(BACKGROUND_SOURCE).not.toContain('@keyframes')
    expect(initialTier({ reducedMotion: true })).toBe('static')
    expect(QUALITY_TIERS.static.glassBlur).toBe(0)
  })

  it('lifts and tilts only for a real mouse', () => {
    // The lift is GSAP's now, gated on a fine pointer and a no-preference visitor.
    expect(MOTION_SOURCE).toContain("(hover: hover) and (pointer: fine)")
    expect(MOTION_SOURCE).toContain('const turn = LIFT.rotation *')
    expect(MOTION_SOURCE).toContain('transformPerspective: LIFT.perspective')
    expect(MOTION_SOURCE).toContain('if (!finePointer()) return')
    expect(MOTION_SOURCE).toContain("if (card.querySelector('.form-control, table')) return")
    // No CSS tilt is left that could double up with it.
    expect(STYLES_SOURCE).not.toContain('perspective(900px)')
  })

  it('counts up to a number the page already shows', () => {
    expect(MOTION_SOURCE).toContain('export async function countUp')
    expect(MOTION_SOURCE).toContain('onUpdate')
    expect(readSource('src/pages/LeaveHomePage.vue')).toContain('countUp(')
    // The totals are in the DOM before any animation runs, so they are correct
    // with motion off.
    expect(readSource('src/pages/LeaveHomePage.vue')).toContain('{{ counts.pending }}')
  })
})

describe('glass readability over the worst backdrop', () => {
  // The tint has to hold AA over the darkest pixel the scene can put behind a
  // panel, not over an average: #000000 is the absolute floor and the second row
  // is the darkest pixel measured in the browser audit.
  const WORST_BACKDROPS = [
    ['#000000', 'absolute floor'],
    ['#14103a', 'darkest measured scene pixel'],
    ['#ffffff', 'lightest (the sweep glow)'],
  ]

  // Every text colour a glass panel carries.
  const INKS = [
    ['#0b1c30', 'body text'],
    ['#12343b', 'headings'],
    ['#444651', 'secondary text'],
    ['#5c7176', 'muted labels and captions'],
    ['#55696d', 'the HR card caption beside an icon tile'],
    ['#4d6468', 'empty state'],
    ['#10504e', 'links'],
    ['#a01b1b', 'error text'],
  ]

  it('keeps every ink at AA on the tinted glass, at both tints', () => {
    const alphas = [
      whiteAlpha(cssVar(STYLES_SOURCE, '--glass-tint')),
      whiteAlpha(cssVar(STYLES_SOURCE, '--glass-tint-strong')),
    ]
    for (const [backdrop, label] of WORST_BACKDROPS) {
      for (const alpha of alphas) {
        const surface = glassOver(backdrop, alpha)
        for (const [ink, inkLabel] of INKS) {
          expect(
            contrast(ink, surface),
            `${inkLabel} ${ink} on ${surface} (${alpha} over ${label})`
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('keeps the light border visible against the glass', () => {
    const border = glassOver('#ffffff', 0.72)
    const surface = glassOver('#14103a', whiteAlpha(cssVar(STYLES_SOURCE, '--glass-tint')))
    expect(contrast(border, surface)).toBeGreaterThan(1.1)
  })
})

describe('panel text tokens', () => {
  // Every text colour the signed-in panels use, against the surface it sits on.
  const PANEL_PAIRS = [
    ['#12343b', '#ffffff', 'titles and card headings'],
    ['#0b1c30', '#ffffff', 'body text'],
    ['#444651', '#ffffff', 'muted body text'],
    ['#5c7176', '#ffffff', 'subtitles, captions and muted values'],
    ['#55696d', '#ffffff', 'HR card caption'],
    ['#55696d', '#f0f7f6', 'HR card caption over the icon tile tint'],
    ['#4d6468', '#ffffff', 'empty-state text'],
    ['#10504e', '#ffffff', 'primary links'],
    ['#a01b1b', '#ffffff', 'error text'],
    ['#6b4300', '#fff8e8', 'read-only note'],
    ['#ffffff', '#98620f', 'read-only badge'],
    ['#faf6f4', '#212121', 'primary button'],
    ['#f0dedb', '#212121', 'dock brand tile'],
    ['#212121', '#f1edeb', 'ink on paper'],
    ['#5f5a58', '#f1edeb', 'muted ink on paper'],
    ['#5f5a58', '#faf6f4', 'muted ink on raised paper'],
    ['#5f5a58', '#ddd5d2', 'disabled button label'],
    ['#d9d0cc', '#212121', 'secondary text on the ink slip'],
    ['#a01b1b', '#f1edeb', 'field error on paper'],
    ['#5c7176', '#faf6f4', 'legacy muted text in a dialog'],
    ['#5c7176', '#f1f5f9', 'muted text on a slate chip'],
  ]

  it('keeps every pair at WCAG AA (4.5:1)', () => {
    for (const [foreground, background, label] of PANEL_PAIRS) {
      const ratio = contrast(foreground, background)
      expect(ratio, `${label}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('darkened exactly the tokens that failed on white', () => {
    expect(contrast('#8b9c9a', '#ffffff')).toBeLessThan(4.5)
    expect(contrast('#b7791f', '#ffffff')).toBeLessThan(4.5)
    expect(contrast('#7c8f93', '#ffffff')).toBeLessThan(4.5)
    expect(contrast('#94a5a7', '#ffffff')).toBeLessThan(4.5)
    expect(contrast('#b3c2c0', '#ffffff')).toBeLessThan(4.5)
    expect(contrast('#9aa8a5', '#ffffff')).toBeLessThan(4.5)

    // Phase 3 moved both pages onto the shared inks, which PANEL_PAIRS measures.
    for (const source of [PROFILE_SOURCE, MY_APPROVERS_SOURCE]) {
      expect(source).toContain('color: var(--ink-muted)')
      expect(source).toContain('background: var(--ink);\n  color: var(--on-ink)')
      expect(source).not.toMatch(/#8b9c9a|#b7791f/)
    }
    expect(ADMIN_SOURCE).not.toContain('color: #94a5a7')
    expect(ADMIN_SOURCE).not.toContain('color: #7c8f93')
    expect(ADMIN_PERMISSIONS_SOURCE).not.toContain('color: #7c8f93')
    expect(ADMIN_PERMISSIONS_SOURCE).not.toContain('color: #b3c2c0')
    expect(CALENDAR_SOURCE).not.toContain('color: #9aa8a5')

    // The one token the glass audit still failed at 4.21:1 next to the mint icon
    // tile, darkened to #55696d. 4.21 -> 4.74 and 5.15 -> 6.00 on white.
    expect(contrast('#5c7176', '#e2eae9')).toBeLessThan(4.5)
    expect(contrast('#55696d', '#e2eae9')).toBeGreaterThanOrEqual(4.5)
    // The home page no longer has the mint caption: its muted ink is the shared
    // token, measured against the scene in tests/hr-home-page.test.js.
    expect(readSource('src/pages/HrHomePage.vue')).not.toContain('--ink-muted:')
  })

  it('leaves the benchmark and the static fallback untouched', () => {
    expect(QUALITY_TIERS.high.material).toBe('standard')
    expect(QUALITY_TIERS.static.objectCount).toBe(0)
    expect(BENCHMARK.frames).toBe(60)
  })
})
