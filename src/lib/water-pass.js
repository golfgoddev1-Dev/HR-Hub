// The water of the high tier: the courtyard is drawn a second time from under the
// surface at half size, and the water shows that picture through moving ripples.
import { HalfFloatType, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, Vector4, WebGLRenderTarget } from 'three'
import { WATER_Y } from './background-scene.js'

const RIPPLES = `
float waterWave(vec2 p) {
  return sin(p.x * 0.7 + uWaterTime * 0.55) * 0.5
    + sin(p.y * 2.3 - uWaterTime * 0.8 + sin(p.x * 0.45) * 1.7) * 0.6
    + sin(p.y * 5.1 + p.x * 1.1 + uWaterTime * 1.15) * 0.28
    + sin(p.y * 9.7 - p.x * 2.3 - uWaterTime * 1.7) * 0.13;
}
`

/** Adds the reflection to a standard material, so shadows, light and fog still apply. */
export function createWater(material) {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType })
  const uniforms = {
    uWaterTime: { value: 0 },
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
        varying vec4 vMirror;
        varying vec3 vPool;
        ${RIPPLES}`)
      .replace('#include <opaque_fragment>', `
        float wave = waterWave(vPool.xz);
        vec2 slope = vec2(waterWave(vPool.xz + vec2(0.12, 0.0)), waterWave(vPool.xz + vec2(0.0, 0.12))) - wave;
        vec3 toEye = cameraPosition - vPool;
        float reach = length(toEye);
        // Far ripples are thinner than a pixel: they calm down instead of flickering.
        float calm = 1.0 / (1.0 + reach * 0.09);
        vec2 mirror = vMirror.xy / vMirror.w + slope * vec2(0.09, 0.16) * calm;
        vec3 image = texture2D(uReflection, clamp(mirror, 0.002, 0.998)).rgb;
        float glance = 1.0 - clamp(toEye.y / reach, 0.0, 1.0);
        float strength = mix(0.34, 0.86, glance * glance);
        outgoingLight = mix(outgoingLight, image, strength);
        // Sky caught on the crests.
        float crest = smoothstep(0.72, 1.15, wave) * calm;
        outgoingLight += vec3(1.0, 0.93, 0.98) * crest * 0.16;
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

  return {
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
      surface.setComponents(0, 1, 0, -WATER_Y).applyMatrix4(eye.matrixWorldInverse)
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
