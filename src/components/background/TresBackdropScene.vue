<script setup>
// The scene graph itself, declared as TresJS components.
//
// The courtyard (src/lib/background-scene.js) is still: its walls, steps, rocks and
// hills are placed once per screen size. Only the water, the pearls, the petals, the
// dust and the camera move, and they are written from the pure layout functions.
// TresJS owns the renderer, the scene and the loop.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  ExtrudeGeometry,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointsMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
} from 'three'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useLoop, useTres } from '@tresjs/core'
import {
  ARCADE,
  CAMERA,
  FLIGHT_LANDED,
  GATE,
  MAX_PARALLAX,
  PLASTER,
  SCENE_MOODS,
  STEP,
  SUN,
  WATER_SIZE,
  WATER_Y,
  archedWall,
  cameraDrift,
  courtyardHalf,
  createFlight,
  driftDust,
  hexToRgb,
  layoutButterflies,
  layoutPearls,
  layoutPetals,
  rippleWater,
  scenePlan,
  startFlight,
  stepFlight,
  tintWater,
} from '../../lib/background-scene.js'
import { createLens } from '../../lib/lens-pass.js'
import { lotusGeometry, moteTexture, padGeometry, plasterTexture, rockGeometry, skyTexture } from '../../lib/scene-surfaces.js'
import { createWater } from '../../lib/water-pass.js'

const props = defineProps({
  config: { type: Object, required: true },
  // 'hero' or 'quiet', from sceneMood(route.path) in the shell.
  mood: { type: String, default: 'quiet' },
  // Where the camera stands, from sceneShot(route.path).
  shot: { type: Array, required: true },
})

// 'arrived': the camera has reached the spot of the current route.
const emit = defineEmits(['arrived'])

const plan = scenePlan(props.config)
const rich = props.config.material === 'standard'
const lit = props.config.material !== 'basic'

// standard at high, Lambert at medium, Basic at low: the tier decides how much
// light maths each surface may cost.
function surface(options, standard = { roughness: 0.9, metalness: 0 }) {
  if (props.config.material === 'standard') return new MeshStandardMaterial({ ...options, ...standard })
  if (props.config.material === 'lambert') return new MeshLambertMaterial(options)
  return new MeshBasicMaterial(options)
}

// ---- Painted surfaces, made once and disposed below: a texture is not part of the
// scene graph's geometry.
const sky = skyTexture()
const plaster = rich ? plasterTexture() : null
const grain = plaster ? { map: plaster, bumpMap: plaster, bumpScale: 1.4 } : {}

// ---- The still parts --------------------------------------------------------
/** An arched wall: the outline comes from the plan, the thickness from extrusion. */
function wallGeometry(spec) {
  const { length, height, arches } = archedWall(spec)
  const shape = new Shape()
  shape.moveTo(0, 0)
  shape.lineTo(0, height)
  shape.lineTo(length, height)
  shape.lineTo(length, 0)
  for (const arch of arches) {
    shape.lineTo(arch.to, 0)
    shape.lineTo(arch.to, arch.spring)
    shape.absarc(arch.center, arch.spring, arch.radius, 0, Math.PI, false)
    shape.lineTo(arch.from, 0)
  }
  shape.closePath()
  return new ExtrudeGeometry(shape, {
    depth: spec.depth,
    // A worn edge catches the sun; only the lit tier can show it.
    bevelEnabled: rich,
    bevelSize: 0.05,
    bevelThickness: 0.05,
    bevelSegments: 2,
    curveSegments: props.config.archSegments,
  })
}
const arcadeGeometry = wallGeometry(ARCADE)
const gateGeometry = wallGeometry({ ...GATE, bays: 1, pier: (GATE.width - GATE.opening) / 2 })
// Two tones per wall, so an arch still reads on the tier without lighting.
const wallMaterials = [surface({ color: PLASTER.face, ...grain }), surface({ color: PLASTER.reveal, ...grain })]

const stepGeometry = new BoxGeometry(STEP.width, 1, STEP.run)
const stepMaterial = surface({ color: PLASTER.step })
const hillGeometry = new SphereGeometry(1, 32, 16)
const hillMaterial = surface({ color: PLASTER.hill })
const boulderGeometry = rockGeometry(rich ? 12 : 3)
const boulderMaterial = surface({ color: PLASTER.rock, ...grain })
const leafGeometry = padGeometry()
const leafMaterial = surface({ color: PLASTER.pad }, { roughness: 0.55, metalness: 0 })
const flowerGeometry = lotusGeometry()
const flowerMaterial = surface({ color: PLASTER.lotus, side: DoubleSide }, { roughness: 0.6, metalness: 0 })

// ---- Water ------------------------------------------------------------------
const waterGeometry = new PlaneGeometry(
  WATER_SIZE.width,
  WATER_SIZE.depth,
  props.config.waterCols,
  props.config.waterRows
)
const waterPositions = waterGeometry.attributes.position
waterPositions.setUsage(DynamicDrawUsage)
const waterColors = new Float32Array(waterPositions.array.length)
tintWater(waterPositions.array, waterColors)
waterGeometry.setAttribute('color', new BufferAttribute(waterColors, 3))
const waterMaterial = surface({ vertexColors: true }, { roughness: 0.4, metalness: 0 })
const water = props.config.mirror ? createWater(waterMaterial) : null

// ---- Pearls and petals ------------------------------------------------------
// A pearl's sheen is three tints blended over the sphere, so it needs no
// environment map.
const pearlGeometry = new SphereGeometry(1, 40, 24)
{
  const normals = pearlGeometry.attributes.normal
  const colors = new Float32Array(normals.count * 3)
  const [warm, cool, pale] = [0xe0b4b4, 0xb9b4d6, 0xe9dfe6].map(hexToRgb)
  for (let index = 0; index < normals.count; index += 1) {
    const up = normals.getY(index) * 0.5 + 0.5
    const side = normals.getX(index) * 0.5 + 0.5
    for (let c = 0; c < 3; c += 1) {
      const base = warm[c] + (cool[c] - warm[c]) * side
      colors[index * 3 + c] = base + (pale[c] - base) * up * up
    }
  }
  pearlGeometry.setAttribute('color', new BufferAttribute(colors, 3))
}
const pearlMaterial = surface({ vertexColors: true }, { roughness: 0.1, metalness: 0.1 })
if (rich && sky) {
  // Soap-film colours that shift with the viewing angle, over a sharp mirror of the sky.
  // It reads the painted sky directly: preparing an environment map froze loading for 0.8s.
  pearlMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uSky = { value: sky }
    shader.fragmentShader = `uniform sampler2D uSky;\n${shader.fragmentShader}`.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      float rim = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
      vec3 film = 0.5 + 0.5 * cos(6.2832 * (rim * 1.6 + normal.y * 0.35 + vec3(0.0, 0.33, 0.67)));
      totalEmissiveRadiance += (film - 0.35) * (0.1 + 0.42 * rim);
      vec3 bounce = inverseTransformDirection(reflect(-normalize(vViewPosition), normalize(normal)), viewMatrix);
      totalEmissiveRadiance += texture2D(uSky, equirectUv(bounce)).rgb * (0.12 + 0.5 * rim * rim * rim);`
    )
  }
}

// A petal: a disc narrowed to an oval and cupped along its length.
const petalGeometry = new CircleGeometry(1, 14)
{
  const at = petalGeometry.attributes.position
  for (let index = 0; index < at.count; index += 1) {
    const x = at.getX(index) * 0.6
    at.setXYZ(index, x, at.getY(index), x * x * 0.9)
  }
  petalGeometry.computeVertexNormals()
}
const petalMaterial = surface({ color: 0xffffff, side: DoubleSide })

// One right wing, hinged on its own y axis: a large upper lobe and a small lower one.
const wingShape = new Shape()
wingShape.moveTo(0, 0.1)
wingShape.bezierCurveTo(0.3, 0.9, 1.1, 1.1, 1.05, 0.55)
wingShape.bezierCurveTo(1, 0.2, 0.6, 0.05, 0.5, 0)
wingShape.bezierCurveTo(0.9, -0.15, 0.8, -0.75, 0.45, -0.7)
wingShape.bezierCurveTo(0.2, -0.65, 0.05, -0.3, 0, -0.1)
wingShape.closePath()
const wingGeometry = new ShapeGeometry(wingShape, 6)
const wingMaterial = surface({ color: 0xfff1ec, side: DoubleSide })

// ---- Dust -------------------------------------------------------------------
const mote = rich ? moteTexture() : null
const dustGeometry = new BufferGeometry()
if (plan.dust.count > 0) {
  dustGeometry.setAttribute('position', new BufferAttribute(plan.dust.positions, 3))
}
const dustMaterial = new PointsMaterial({
  color: 0xffffff,
  size: 0.07,
  map: mote,
  transparent: true,
  opacity: 0.7,
  depthWrite: false,
  sizeAttenuation: true,
})

// ---- Refs and scratch state -----------------------------------------------------
const cameraRef = ref(null)
const sunRef = ref(null)
const waterRef = ref(null)
const leafRef = ref(null)
const flowerRef = ref(null)
const pearlRef = ref(null)
const petalRef = ref(null)
const wingRef = ref(null)

const field = { width: 20, height: 12 }
// Half the courtyard and its scale against the full-size one; a resize rebuilds it.
const court = shallowRef({ half: ARCADE.halfWidth, fit: 1 })
const flight = createFlight(props.shot)
let landed = true
let planted = false
let speed = SCENE_MOODS[props.mood].speed
const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 }
const pearlSlots = []
const petalSlots = []
const wingSlots = []
const tint = new Color()
const dummy = new Object3D()
const hinge = new Object3D()
dummy.add(hinge)

let elapsed = 0
let clock = 0
let frame = 0
let primed = false

function measure() {
  if (typeof window === 'undefined') return
  const width = Math.max(1, Math.round(window.innerWidth || 1))
  const height = Math.max(1, Math.round(window.innerHeight || 1))
  field.height = 2 * Math.tan((CAMERA.fov * Math.PI) / 360) * CAMERA.z
  field.width = field.height * (width / height)
  const half = courtyardHalf(field)
  court.value = { half, fit: Math.max(0.5, half / ARCADE.halfWidth) }
  planted = false
}

watch(
  () => props.shot,
  (shot) => {
    startFlight(flight, shot)
    landed = false
  }
)

/** Colours every petal once, the first time its mesh exists. */
function prime() {
  const mesh = petalRef.value
  if (!mesh || !pearlRef.value) return false
  for (let index = 0; index < plan.petals.length; index += 1) {
    mesh.setColorAt(index, tint.setHex(plan.petals[index].tint))
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  pearlRef.value.instanceMatrix.setUsage(DynamicDrawUsage)
  // The reflection leaves the small falling things out; the camera sees both layers.
  for (const small of [mesh, wingRef.value, leafRef.value, flowerRef.value]) small?.layers.set(1)
  cameraRef.value?.layers.enable(1)
  if (sunRef.value) {
    const { shadow, target } = sunRef.value
    target.position.set(0, 0, -11)
    target.updateMatrixWorld()
    Object.assign(shadow.camera, { left: -26, right: 26, top: 18, bottom: -18, near: 1, far: 70 })
    shadow.camera.updateProjectionMatrix()
    shadow.mapSize.set(2048, 2048)
    shadow.radius = 3
    shadow.normalBias = 0.05
    shadow.bias = -0.0004
  }
  return true
}

/** Sets the lotus on the water once per screen size. */
function plant() {
  const { half, fit } = court.value
  for (const [index, lily] of plan.lotus.entries()) {
    dummy.position.set(lily.side * half, WATER_Y + 0.03, lily.z)
    dummy.rotation.set(0, lily.turn, 0)
    dummy.scale.setScalar(lily.size * fit)
    dummy.updateMatrix()
    leafRef.value?.setMatrixAt(index, dummy.matrix)
    dummy.scale.multiplyScalar(0.62)
    dummy.updateMatrix()
    flowerRef.value?.setMatrixAt(index, dummy.matrix)
  }
  if (leafRef.value) leafRef.value.instanceMatrix.needsUpdate = true
  if (flowerRef.value) flowerRef.value.instanceMatrix.needsUpdate = true
  planted = true
}

/** Copies the layout slots into an instanced mesh. */
function write(mesh, slots, count) {
  for (let index = 0; index < count; index += 1) {
    const slot = slots[index]
    dummy.position.set(slot.x, slot.y, slot.z)
    dummy.rotation.set(slot.rx, slot.ry, slot.rz)
    dummy.scale.setScalar(slot.scale)
    dummy.updateMatrix()
    mesh.setMatrixAt(index, dummy.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
}

/** A wing turns on the body's hinge, so it needs the body's matrix first. */
function writeWings(mesh, count) {
  dummy.rotation.order = 'YXZ'
  for (let index = 0; index < count; index += 1) {
    const slot = wingSlots[index]
    dummy.position.set(slot.x, slot.y, slot.z)
    dummy.rotation.set(slot.rx, slot.ry, 0)
    dummy.scale.setScalar(slot.scale)
    hinge.rotation.y = slot.mirror ? slot.flap : -slot.flap
    hinge.scale.x = slot.mirror ? -1 : 1
    dummy.updateMatrixWorld(true)
    mesh.setMatrixAt(index, hinge.matrixWorld)
  }
  dummy.rotation.order = 'XYZ'
  mesh.instanceMatrix.needsUpdate = true
}

const { onBeforeRender, render } = useLoop()
const lens = props.config.postProcessing ? createLens() : null
let rush = 0
const { renderer, scene, camera } = useTres()
if (scene.value) scene.value.background = sky
if (lens) {
  // Only the pearls move among the things that cast a shadow, and they move slowly.
  renderer.shadowMap.autoUpdate = false
  // Shaders compile off the main thread first; until then the CSS backdrop shows.
  let compiled = null
  render((done) => {
    if (camera.value && primed && !compiled) {
      compiled = 'pending'
      const show = () => {
        compiled = 'ready'
        // Drawing before the first shadow map exists is a WebGL error, and the walls go missing.
        renderer.shadowMap.needsUpdate = true
      }
      lens.prepare(renderer, scene.value, camera.value).then(show, show)
    }
    if (compiled === 'ready') {
      if (frame % 6 === 0) renderer.shadowMap.needsUpdate = true
      if (water && waterRef.value) water.render(renderer, scene.value, camera.value, waterRef.value, clock)
      lens.render(renderer, scene.value, camera.value, clock, rush)
    }
    done()
  })
}

onMounted(() => {
  measure()
  window.addEventListener('resize', measure)
  window.addEventListener('orientationchange', measure)
  if (props.config.mouseParallax && typeof window !== 'undefined') {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerleave', onPointerLeave)
  }
})

function onPointerMove(event) {
  const width = window.innerWidth || 1
  const height = window.innerHeight || 1
  pointer.targetX = ((event.clientX ?? 0) / width) * 2 - 1
  pointer.targetY = ((event.clientY ?? 0) / height) * 2 - 1
}

function onPointerLeave() {
  pointer.targetX = 0
  pointer.targetY = 0
}

const stopLoop = onBeforeRender((context) => {
  // TresJS reports delta in seconds; guard a millisecond clock just in case.
  const raw = Number(context?.delta) || 0
  const step = raw > 0.5 ? raw / 1000 : raw
  const tick = step > 0 && step < 1 ? step : 1 / 60
  clock += tick
  rush = stepFlight(flight, tick)
  if (!landed && flight.t >= FLIGHT_LANDED) {
    landed = true
    emit('arrived')
  }
  speed += (SCENE_MOODS[props.mood].speed - speed) * Math.min(1, tick * 4)
  elapsed += tick * speed

  if (!primed) primed = prime()
  if (!primed) return
  if (!planted) plant()

  const ease = Math.min(1, tick * 3)
  const before = { x: pointer.x, y: pointer.y }
  pointer.x += (pointer.targetX - pointer.x) * ease
  pointer.y += (pointer.targetY - pointer.y) * ease
  frame += 1
  lens?.smear(
    pointer.x / 2 + 0.5,
    0.5 - pointer.y / 2,
    (pointer.x - before.x) / 2,
    (before.y - pointer.y) / 2
  )

  const state = { time: elapsed, elapsed, field, pointer, half: court.value.half, fit: court.value.fit }

  if (cameraRef.value) {
    cameraDrift(
      { elapsed, pointer, strength: MAX_PARALLAX * court.value.fit, shot: flight.live, half: court.value.half },
      cameraRef.value
    )
  }

  // The reflecting water ripples in its shader. The plain one moves slowly, so every
  // other frame is enough for it.
  if (!water && frame % 2 === 0) {
    rippleWater(waterPositions.array, elapsed)
    waterPositions.needsUpdate = true
    if (lit) waterGeometry.computeVertexNormals()
  }

  write(pearlRef.value, pearlSlots, layoutPearls(plan, state, pearlSlots))
  write(petalRef.value, petalSlots, layoutPetals(plan, state, petalSlots))
  if (wingRef.value) writeWings(wingRef.value, layoutButterflies(plan, state, wingSlots))

  if (plan.dust.count > 0) {
    driftDust(plan, state)
    const attribute = dustGeometry.getAttribute('position')
    if (attribute) attribute.needsUpdate = true
  }
})

onBeforeUnmount(() => {
  if (typeof stopLoop === 'object' && typeof stopLoop.off === 'function') stopLoop.off()
  sky?.dispose()
  plaster?.dispose()
  mote?.dispose()
  water?.dispose()
  lens?.dispose()
  window.removeEventListener('resize', measure)
  window.removeEventListener('orientationchange', measure)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerleave', onPointerLeave)
})
</script>

<template>
  <TresPerspectiveCamera ref="cameraRef" :position="[0, CAMERA.y, CAMERA.z]" :fov="CAMERA.fov" :near="CAMERA.near" :far="CAMERA.far" />
  <TresFog :args="[PLASTER.fog, 16, 62]" />

  <!-- Shade is lilac, like the sky it comes from; the sun is warm. -->
  <TresAmbientLight :color="SUN.shade" :intensity="SUN.ambient" />
  <TresDirectionalLight
    ref="sunRef"
    :position="SUN.direction.map((part, axis) => part * 34 + (axis === 2 ? -11 : 0))"
    :color="SUN.colour"
    :intensity="SUN.intensity"
    :cast-shadow="config.shadows"
  />

  <TresMesh
    v-for="(hill, hillIndex) in plan.hills"
    :key="`hill-${hillIndex}`"
    :args="[hillGeometry, hillMaterial]"
    :position="[hill.x, hill.y, hill.z]"
    :scale="[hill.sx, hill.sy, hill.sz]"
  />

  <TresMesh
    v-for="side in [-1, 1]"
    :key="side"
    :args="[arcadeGeometry, wallMaterials]"
    :position="[side < 0 ? -court.half - ARCADE.depth : court.half, WATER_Y, ARCADE.z]"
    :rotation="[0, Math.PI / 2, 0]"
    cast-shadow
    receive-shadow
  />
  <TresMesh
    :args="[gateGeometry, wallMaterials]"
    :position="[(-GATE.width / 2) * court.fit, WATER_Y, GATE.z - GATE.depth]"
    :scale="[court.fit, court.fit, 1]"
    cast-shadow
    receive-shadow
  />

  <TresMesh
    v-for="(stepItem, stepIndex) in plan.steps"
    :key="`step-${stepIndex}`"
    :args="[stepGeometry, stepMaterial]"
    :position="[0, WATER_Y + stepItem.y, stepItem.z]"
    :scale="[court.fit, stepItem.height, 1]"
    cast-shadow
    receive-shadow
  />

  <TresMesh
    v-for="(rock, rockIndex) in plan.rocks"
    :key="`rock-${rockIndex}`"
    :args="[boulderGeometry, boulderMaterial]"
    :position="[rock.side * court.half, WATER_Y + rock.size * court.fit * 0.18, rock.z]"
    :rotation="[0, rock.turn, 0]"
    :scale="rock.size * court.fit"
    cast-shadow
    receive-shadow
  />

  <TresMesh
    v-if="plan.water"
    ref="waterRef"
    :args="[waterGeometry, waterMaterial]"
    :position="[0, WATER_Y, WATER_SIZE.z]"
    :rotation="[-Math.PI / 2, 0, 0]"
    :frustum-culled="false"
    receive-shadow
  />

  <template v-if="plan.lotus.length > 0">
    <TresInstancedMesh ref="leafRef" :args="[leafGeometry, leafMaterial, plan.lotus.length]" :frustum-culled="false" receive-shadow />
    <TresInstancedMesh ref="flowerRef" :args="[flowerGeometry, flowerMaterial, plan.lotus.length]" :frustum-culled="false" receive-shadow />
  </template>

  <TresInstancedMesh
    ref="pearlRef"
    :args="[pearlGeometry, pearlMaterial, plan.pearls.length]"
    :frustum-culled="false"
    cast-shadow
  />

  <TresInstancedMesh
    ref="petalRef"
    :args="[petalGeometry, petalMaterial, plan.petals.length]"
    :frustum-culled="false"
  />

  <TresInstancedMesh
    v-if="plan.butterflies.length > 0"
    ref="wingRef"
    :args="[wingGeometry, wingMaterial, plan.butterflies.length * 2]"
    :frustum-culled="false"
  />

  <TresPoints v-if="plan.dust.count > 0" :args="[dustGeometry, dustMaterial]" :frustum-culled="false" />
</template>
