// The water of the lit tiers: the courtyard is drawn a second time from under the
// surface at half size, and the water shows that picture through fine wind ripples.
// The pointer drags the surface itself along (src/lib/water-flow.js).
import { HalfFloatType, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, Vector4, WebGLRenderTarget } from 'three'
import { WATER_Y, follow } from './background-scene.js'
import { FLOW_SIZE, createFlow } from './water-flow.js'

// Three sizes of the same painted ripples drift over each other, so no pattern repeats.
// They are long across and short in depth, the way wind leaves them.
const RIPPLES = `
vec2 waterSlope(vec2 p) {
  float t = uWaterTime;
  return (texture2D(uRipples, p * vec2(0.021, 0.062) + t * vec2(0.0045, 0.0075)).xy - 0.5)
    + (texture2D(uRipples, p * vec2(0.057, 0.173) + t * vec2(-0.0085, 0.013)).xy - 0.5) * 0.8
    + (texture2D(uRipples, p * vec2(0.151, 0.447) + t * vec2(0.021, -0.027)).xy - 0.5) * 0.55;
}
// How far the pointer has carried the water here, in world units.
vec2 waterCarried(vec2 p) {
  return texture2D(uFlow, (p - uFlowCorner) / ${FLOW_SIZE}.0).zw * uFlowAwake;
}
`

/** Adds the reflection to a standard material, so shadows, light and fog still apply. */
export function createWater(material, ripples) {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType })
  const flow = createFlow()
  const uniforms = {
    ...flow.uniforms,
    uWaterTime: { value: 0 },
    uRipples: { value: ripples },
    uReflection: { value: target.texture },
    uReflectionMatrix: { value: new Matrix4() },
  }

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vPool;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vPool = (modelMatrix * vec4(transformed, 1.0)).xyz;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uRipples;
        uniform sampler2D uReflection;
        uniform mat4 uReflectionMatrix;
        uniform sampler2D uFlow;
        uniform vec2 uFlowCorner;
        uniform float uFlowAwake;
        varying vec3 vPool;
        ${RIPPLES}`)
      .replace('#include <opaque_fragment>', `
        vec3 toEye = cameraPosition - vPool;
        float reach = length(toEye);
        vec2 carried = waterCarried(vPool.xz);
        vec2 slope = waterSlope(vPool.xz - carried);
        // Far ripples are thinner than a pixel: they calm down instead of flickering.
        float calm = 1.0 / (1.0 + reach * 0.05);
        // A swell rises where the water is carried furthest; its sides catch or lose the light.
        float swell = length(carried);
        vec2 bank = vec2(length(waterCarried(vPool.xz + vec2(0.24, 0.0))), length(waterCarried(vPool.xz + vec2(0.0, 0.24)))) - swell;
        // The mirrored picture is dragged along with the water.
        vec4 seen = uReflectionMatrix * vec4(vPool.x - carried.x * 0.8, vPool.y, vPool.z - carried.y * 0.8, 1.0);
        vec2 mirror = seen.xy / seen.w + slope * vec2(0.07, 0.2) * calm + bank * vec2(0.06, 0.1);
        // Rough water stretches what it mirrors towards the eye.
        vec2 smear = vec2(0.0, 0.0065);
        vec3 image = (texture2D(uReflection, clamp(mirror, 0.002, 0.998)).rgb * 2.0
          + texture2D(uReflection, clamp(mirror + smear, 0.002, 0.998)).rgb
          + texture2D(uReflection, clamp(mirror - smear, 0.002, 0.998)).rgb) * 0.25;
        float glance = 1.0 - clamp(toEye.y / reach, 0.0, 1.0);
        float strength = mix(0.34, 0.86, glance * glance);
        outgoingLight = mix(outgoingLight, image, strength);
        // Deep water keeps some of the light; each ripple shows a bright side and a dark one.
        outgoingLight *= vec3(0.9, 0.85, 0.9) * (1.0 - smoothstep(0.04, 0.32, -slope.y) * calm * 0.22);
        outgoingLight += vec3(1.0, 0.92, 0.97) * smoothstep(0.05, 0.36, slope.y) * calm * 0.2;
        float lit = dot(bank, vec2(-0.55, 0.85)) * 4.0;
        outgoingLight += vec3(1.0, 0.95, 0.99) * (smoothstep(0.0, 1.0, lit) * 0.5 + min(swell, 1.0) * 0.1);
        outgoingLight *= 1.0 - smoothstep(0.0, 1.0, -lit) * 0.3;
        #include <opaque_fragment>`)
  }

  const eye = new PerspectiveCamera()
  // Small falling things (layer 1) are left out of the reflection.
  eye.layers.set(0)
  const forward = new Vector3()
  const position = new Vector3()
  const surface = new Plane()
  const clip = new Vector4()
  const corner = new Vector4()
  const bias = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
  const size = new Vector2()

  const ray = new Vector3()
  // Where the hand is on the screen: it trails the pointer a little, so a stroke is a curve.
  const hand = { x: 0, y: 0, vx: 0, vy: 0, on: false }

  /** Where a screen point (-1..1, y down) meets the water, or null for the sky and the far end. */
  function hit(view, x, y) {
    ray.set(x, -y, 0.5).unproject(view).sub(view.position)
    const far = (WATER_Y - view.position.y) / ray.y
    if (!(far > 0) || ray.length() * far > 26) return null
    return { x: view.position.x + ray.x * far, z: view.position.z + ray.z * far }
  }

  return {
    /** Compiles the reflection's own shaders off the main thread. */
    prepare(renderer, scene, view) {
      renderer.setRenderTarget(target)
      const ready = renderer.compileAsync(scene, view)
      renderer.setRenderTarget(null)
      return Promise.all([ready, flow.prepare(renderer)])
    },
    /**
     * Drags the water along the pointer's path (targetX, targetY). The stroke is measured
     * on the screen, so a camera that drifts or flies never stirs by itself. Returns it.
     */
    stir(view, pointer, tick) {
      if (!hand.on || !pointer.inside) {
        // The pointer appears or leaves: nothing has crossed the water yet.
        Object.assign(hand, { x: pointer.targetX, y: pointer.targetY, vx: 0, vy: 0, on: pointer.inside })
        return null
      }
      const { x, y } = hand
      follow(hand, 'x', 'vx', pointer.targetX, 22, tick)
      follow(hand, 'y', 'vy', pointer.targetY, 22, tick)
      if (Math.hypot(hand.x - x, hand.y - y) < 0.0008) return null
      const from = hit(view, x, y)
      const to = from && hit(view, hand.x, hand.y)
      if (!to) return null
      const dx = (to.x - from.x) / tick
      // A small step up the screen is a long way over the water: only part of it counts.
      const dz = ((to.z - from.z) / tick) * 0.3
      // Water gives way less and less to a faster hand.
      const slip = 0.6 / (1 + Math.hypot(dx, dz) * 0.13)
      const reach = Math.hypot(to.x - view.position.x, WATER_Y - view.position.y, to.z - view.position.z)
      const stroke = { from, to, dx: dx * slip, dz: dz * slip, radius: 0.24 + reach * 0.036 }
      flow.push(stroke)
      return stroke
    },
    render(renderer, scene, view, mesh, time, tick) {
      renderer.getDrawingBufferSize(size)
      const width = Math.max(1, Math.round(size.x / 2))
      const height = Math.max(1, Math.round(size.y / 2))
      if (target.width !== width || target.height !== height) target.setSize(width, height)
      uniforms.uWaterTime.value = time

      view.updateMatrixWorld()
      position.setFromMatrixPosition(view.matrixWorld)
      view.getWorldDirection(forward)
      flow.step(renderer, position, forward, tick)
      eye.position.set(position.x, 2 * WATER_Y - position.y, position.z)
      eye.up.set(0, 1, 0).applyQuaternion(view.quaternion)
      eye.up.y *= -1
      eye.lookAt(position.x + forward.x, eye.position.y - forward.y, position.z + forward.z)
      eye.updateMatrixWorld()
      eye.projectionMatrix.copy(view.projectionMatrix)
      uniforms.uReflectionMatrix.value.copy(bias).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse)

      // Tilt the near plane onto the surface, so nothing under the water is reflected.
      surface.setComponents(0, 1, 0, 0.3 - WATER_Y).applyMatrix4(eye.matrixWorldInverse)
      clip.set(surface.normal.x, surface.normal.y, surface.normal.z, surface.constant)
      const e = eye.projectionMatrix.elements
      corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14])
      clip.multiplyScalar(2 / clip.dot(corner))
      e[2] = clip.x
      e[6] = clip.y
      e[10] = clip.z + 1
      e[14] = clip.w
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()

      mesh.visible = false
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene, eye)
      renderer.setRenderTarget(null)
      mesh.visible = true
    },
    dispose() {
      target.dispose()
      flow.dispose()
    },
  }
}
