// The water of the high tier: the courtyard is drawn a second time from under the
// surface at half size, and the water shows that picture through moving ripples.
// The pointer stirs it: a short trail of pushes curls the surface and dies away.
import { HalfFloatType, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, Vector4, WebGLRenderTarget } from 'three'
import { WATER_Y } from './background-scene.js'

const STIRS = 12

const RIPPLES = `
float waterWave(vec2 p) {
  return sin(p.x * 0.7 + uWaterTime * 0.55) * 0.5
    + sin(p.y * 2.3 - uWaterTime * 0.8 + sin(p.x * 0.45) * 1.7) * 0.6
    + sin(p.y * 5.1 + p.x * 1.1 + uWaterTime * 1.15) * 0.28
    + sin(p.y * 9.7 - p.x * 2.3 - uWaterTime * 1.7) * 0.13;
}
// Each push drags the water along and leaves a curl on either side of its path.
vec2 waterStir(vec2 p, float reach) {
  vec2 drag = vec2(0.0);
  float tight = 1.0 / (0.35 + reach * reach * 0.0075);
  for (int i = 0; i < ${STIRS}; i++) {
    vec2 d = p - uStir[i].xy;
    vec2 v = uStir[i].zw;
    float near = exp(-dot(d, d) * tight);
    drag += (v + vec2(-d.y, d.x) * (v.x * d.y - v.y * d.x) * tight * 1.6) * near;
  }
  return drag;
}
`

/** Adds the reflection to a standard material, so shadows, light and fog still apply. */
export function createWater(material) {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType })
  // x and z of a push on the water, then its direction and force.
  const stirs = Array.from({ length: STIRS }, () => new Vector4(0, 0, 0, 0))
  const uniforms = {
    uWaterTime: { value: 0 },
    uStir: { value: stirs },
    uReflection: { value: target.texture },
    uReflectionMatrix: { value: new Matrix4() },
  }

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform mat4 uReflectionMatrix;
        varying vec4 vMirror;
        varying vec3 vPool;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vPool = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vMirror = uReflectionMatrix * vec4(vPool, 1.0);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWaterTime;
        uniform sampler2D uReflection;
        uniform vec4 uStir[${STIRS}];
        varying vec4 vMirror;
        varying vec3 vPool;
        ${RIPPLES}`)
      .replace('#include <opaque_fragment>', `
        vec3 toEye = cameraPosition - vPool;
        float reach = length(toEye);
        vec2 drag = waterStir(vPool.xz, reach);
        vec2 pool = vPool.xz - drag * 1.5;
        float wave = waterWave(pool);
        vec2 slope = vec2(waterWave(pool + vec2(0.12, 0.0)), waterWave(pool + vec2(0.0, 0.12))) - wave;
        // Far ripples are thinner than a pixel: they calm down instead of flickering.
        float calm = 1.0 / (1.0 + reach * 0.09);
        vec2 mirror = vMirror.xy / vMirror.w + slope * vec2(0.09, 0.16) * calm + drag * vec2(-0.05, 0.05);
        vec3 image = texture2D(uReflection, clamp(mirror, 0.002, 0.998)).rgb;
        float glance = 1.0 - clamp(toEye.y / reach, 0.0, 1.0);
        float strength = mix(0.34, 0.86, glance * glance);
        outgoingLight = mix(outgoingLight, image, strength);
        // Sky caught on the crests.
        float crest = smoothstep(0.72, 1.15, wave) * calm;
        outgoingLight += vec3(1.0, 0.93, 0.98) * crest * 0.16;
        // Stirred water folds into bright silk.
        float churn = min(1.0, length(drag) * 1.1);
        float fold = 0.5 + 0.5 * sin(pool.x * 1.7 + pool.y * 2.9 + wave * 1.3);
        outgoingLight += vec3(1.0, 0.94, 1.0) * churn * smoothstep(0.45, 1.0, fold) * 0.5;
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
  const from = { x: 0, y: 0, age: Infinity }
  let slot = 0

  /** Where a screen point (-1..1, y down) meets the water, or null for the sky and the far end. */
  function hit(view, x, y) {
    ray.set(x, -y, 0.5).unproject(view).sub(view.position)
    const far = (WATER_Y - view.position.y) / ray.y
    if (!(far > 0) || ray.length() * far > 45) return null
    return { x: view.position.x + ray.x * far, z: view.position.z + ray.z * far }
  }

  return {
    /** Compiles the reflection's own shaders off the main thread. */
    prepare(renderer, scene, view) {
      renderer.setRenderTarget(target)
      const ready = renderer.compileAsync(scene, view)
      renderer.setRenderTarget(null)
      return ready
    },
    /**
     * Pushes the water along a stroke of the pointer (targetX, targetY). The stroke is
     * measured on the screen, so a camera that drifts or flies never stirs by itself.
     */
    stir(view, pointer, tick) {
      const fade = Math.exp(-tick / 0.5)
      for (const push of stirs) {
        push.z *= fade
        push.w *= fade
      }
      const { targetX: x, targetY: y } = pointer
      const moved = Math.hypot(x - from.x, y - from.y)
      from.age += tick
      // Too short a stroke waits to grow; a slow one, or a jump, is no stroke at all.
      if (moved < 0.03 && from.age < 0.12) return
      const stroke = moved >= 0.03 && moved < 0.7 && from.age < 0.2
      const start = stroke ? hit(view, from.x, from.y) : null
      const end = start && hit(view, x, y)
      Object.assign(from, { x, y, age: 0 })
      if (!end) return
      const dx = end.x - start.x
      const dz = end.z - start.z
      const length = Math.hypot(dx, dz)
      if (!(length > 0)) return
      const force = Math.min(1, length * 0.9) / length
      slot = (slot + 1) % STIRS
      stirs[slot].set(end.x, end.z, dx * force, dz * force)
    },
    render(renderer, scene, view, mesh, time) {
      renderer.getDrawingBufferSize(size)
      const width = Math.max(1, Math.round(size.x / 2))
      const height = Math.max(1, Math.round(size.y / 2))
      if (target.width !== width || target.height !== height) target.setSize(width, height)
      uniforms.uWaterTime.value = time

      view.updateMatrixWorld()
      position.setFromMatrixPosition(view.matrixWorld)
      view.getWorldDirection(forward)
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
    },
  }
}
