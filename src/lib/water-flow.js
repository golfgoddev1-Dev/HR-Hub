// How the pointer moves the water: a small fluid simulation on the GPU. A square of
// water in front of the camera keeps two things per cell: how fast the surface flows
// (xy) and how far it has been carried (zw). Each frame the flow carries itself along,
// the pointer drags it, and a pressure solve turns pushes into curls. A few 256-pixel
// draws, and none at all while the water is at rest.
import {
  HalfFloatType,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from 'three'

const CELLS = 256
/** Side of the simulated square, in world units, and how far ahead its middle lies. */
export const FLOW_SIZE = 30
const AHEAD = 15
// shortcut: strokes past the sides of the square are ignored, widen it if a wide screen shows that.
const CELL = FLOW_SIZE / CELLS
// Even, so the last answer always lands in the same target.
const PRESSURE_ROUNDS = 8
// The flow has died away by then, and the simulation sleeps.
const REST_AFTER = 7

const vertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const HEAD = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uField;
uniform sampler2D uPressure;
const float CELL = 1.0 / ${CELLS}.0;
const vec2 X = vec2(CELL, 0.0);
const vec2 Y = vec2(0.0, CELL);
`

const CARRY = `${HEAD}
uniform vec2 uShift;
uniform vec2 uFrom;
uniform vec2 uTo;
uniform vec2 uDrag;
uniform float uRadius;
uniform float uTick;
uniform float uKeep;
void main() {
  vec2 here = vUv + uShift;
  vec2 back = here - texture2D(uField, here).xy * uTick / ${FLOW_SIZE}.0;
  vec4 water = texture2D(uField, back) * uKeep;
  water.xy *= exp(-uTick / 0.85);
  water.zw *= exp(-uTick / 1.5);
  // The hand passes along a line, not a row of dots.
  vec2 path = uTo - uFrom;
  vec2 d = vUv - uFrom;
  d -= path * clamp(dot(d, path) / max(dot(path, path), 1e-9), 0.0, 1.0);
  float grip = exp(-dot(d, d) / (uRadius * uRadius)) * min(1.0, uTick * 34.0);
  water.xy += (uDrag - water.xy) * grip * step(1e-5, dot(uDrag, uDrag));
  water.zw += water.xy * uTick;
  vec2 rim = smoothstep(0.0, 0.06, vUv) * smoothstep(0.0, 0.06, 1.0 - vUv);
  gl_FragColor = water * rim.x * rim.y;
}`

const PRESSURE = `${HEAD}
void main() {
  float spread = texture2D(uField, vUv + X).x - texture2D(uField, vUv - X).x
    + texture2D(uField, vUv + Y).y - texture2D(uField, vUv - Y).y;
  float around = texture2D(uPressure, vUv + X).x + texture2D(uPressure, vUv - X).x
    + texture2D(uPressure, vUv + Y).x + texture2D(uPressure, vUv - Y).x;
  gl_FragColor = vec4((around - spread * 0.5) * 0.25, 0.0, 0.0, 1.0);
}`

const SETTLE = `${HEAD}
void main() {
  vec4 water = texture2D(uField, vUv);
  water.xy -= 0.5 * vec2(
    texture2D(uPressure, vUv + X).x - texture2D(uPressure, vUv - X).x,
    texture2D(uPressure, vUv + Y).x - texture2D(uPressure, vUv - Y).x);
  gl_FragColor = water;
}`

export function createFlow() {
  const target = () => new WebGLRenderTarget(CELLS, CELLS, { type: HalfFloatType, depthBuffer: false })
  let [field, nextField, pressure, nextPressure] = [target(), target(), target(), target()]
  const shared = { uField: { value: null }, uPressure: { value: null } }
  const pass = (fragmentShader, uniforms = {}) =>
    new ShaderMaterial({
      vertexShader,
      fragmentShader,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      uniforms: { ...shared, ...uniforms },
    })
  const carry = pass(CARRY, {
    uShift: { value: new Vector2() },
    uFrom: { value: new Vector2() },
    uTo: { value: new Vector2() },
    uDrag: { value: new Vector2() },
    uRadius: { value: 1 },
    uTick: { value: 0 },
    uKeep: { value: 0 },
  })
  const solve = pass(PRESSURE)
  const settle = pass(SETTLE)

  const geometry = new PlaneGeometry(2, 2)
  const quad = new Mesh(geometry, carry)
  quad.frustumCulled = false
  const screen = new Scene()
  screen.add(quad)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  // What the water's own shader reads: the square's corner and how awake it is.
  const uniforms = { uFlow: { value: field.texture }, uFlowCorner: { value: new Vector2() }, uFlowAwake: { value: 0 } }
  const corner = uniforms.uFlowCorner.value
  let awake = 0
  let stroke = null

  function draw(renderer, material, into) {
    quad.material = material
    renderer.setRenderTarget(into)
    renderer.render(screen, camera)
  }

  return {
    uniforms,
    /** One stroke across the water, in world units: { from, to, dx, dz, radius }. */
    push(next) {
      stroke = next
    },
    prepare(renderer) {
      return Promise.all([carry, solve, settle].map((material) => {
        quad.material = material
        renderer.setRenderTarget(field)
        const ready = renderer.compileAsync(screen, camera)
        renderer.setRenderTarget(null)
        return ready
      }))
    },
    step(renderer, position, forward, tick) {
      if (!stroke && awake <= 0) return
      // The square follows the camera in whole cells, so moving it never blurs it.
      const flat = Math.hypot(forward.x, forward.z) || 1
      const x = Math.round((position.x + (forward.x / flat) * AHEAD - FLOW_SIZE / 2) / CELL) * CELL
      const z = Math.round((position.z + (forward.z / flat) * AHEAD - FLOW_SIZE / 2) / CELL) * CELL
      const set = carry.uniforms
      // Waking up starts from still water, whatever the last stir left behind.
      set.uKeep.value = awake > 0 ? 1 : 0
      if (awake <= 0) corner.set(x, z)
      set.uShift.value.set((x - corner.x) / FLOW_SIZE, (z - corner.y) / FLOW_SIZE)
      corner.set(x, z)
      set.uTick.value = tick
      if (stroke) {
        set.uFrom.value.set((stroke.from.x - x) / FLOW_SIZE, (stroke.from.z - z) / FLOW_SIZE)
        set.uTo.value.set((stroke.to.x - x) / FLOW_SIZE, (stroke.to.z - z) / FLOW_SIZE)
        set.uDrag.value.set(stroke.dx, stroke.dz)
        set.uRadius.value = stroke.radius / FLOW_SIZE
        awake = REST_AFTER
      } else {
        set.uDrag.value.set(0, 0)
        awake -= tick
      }
      stroke = null
      uniforms.uFlowAwake.value = Math.min(1, Math.max(0, awake))

      shared.uField.value = field.texture
      draw(renderer, carry, nextField)
      shared.uField.value = nextField.texture
      for (let round = 0; round < PRESSURE_ROUNDS; round += 1) {
        shared.uPressure.value = pressure.texture
        draw(renderer, solve, nextPressure)
        ;[pressure, nextPressure] = [nextPressure, pressure]
      }
      shared.uPressure.value = pressure.texture
      draw(renderer, settle, field)
      renderer.setRenderTarget(null)
      uniforms.uFlow.value = field.texture
    },
    dispose() {
      for (const old of [field, nextField, pressure, nextPressure, carry, solve, settle, geometry]) old.dispose()
    },
  }
}
