// The camera lens over the 3D field, on the high tier only: one full-screen draw
// that bends the picture slightly, splits the colours towards the screen edges,
// smears it along the pointer's path and adds moving film grain.
import {
  HalfFloatType,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderTarget,
} from 'three'

export const TRAIL = 8

const vertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`

const fragmentShader = `
uniform sampler2D uScene;
uniform vec2 uAspect;
uniform float uTime;
uniform float uFlight;
uniform vec4 uTrail[${TRAIL}];
varying vec2 vUv;

float hash(vec2 p) {
  // No sine: at large coordinates it repeats and draws diagonal lines across the sky.
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec2 fromCentre = vUv - 0.5;
  float edge = dot(fromCentre, fromCentre) * 2.0;

  vec2 push = vec2(0.0);
  for (int i = 0; i < ${TRAIL}; i++) {
    vec2 d = (vUv - uTrail[i].xy) * uAspect;
    push += uTrail[i].zw * exp(-dot(d, d) * 70.0);
  }

  vec2 at = 0.5 + fromCentre * (0.95 + 0.05 * edge) - push;
  vec2 split = fromCentre * edge * (0.01 + 0.012 * uFlight) + push * 0.06;

  vec4 middle = texture2D(uScene, at);
  vec4 warm = texture2D(uScene, at + split);
  vec4 cool = texture2D(uScene, at - split);
  gl_FragColor = vec4(warm.r, middle.g, cool.b, max(middle.a, max(warm.a, cool.a)));
  #include <colorspace_fragment>
  float grain = hash(gl_FragCoord.xy + mod(floor(uTime * 24.0), 64.0) * 17.0) - 0.5;
  gl_FragColor.rgb += grain * 0.085 * gl_FragColor.a;
}`

/** The same steps with nothing in front of the scene, for a tier that cannot afford the lens. */
export function createPlainLens() {
  return {
    smear() {},
    prepare: (renderer, scene, view) => renderer.compileAsync(scene, view),
    render: (renderer, scene, view) => renderer.render(scene, view),
    dispose() {},
  }
}

export function createLens() {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 })
  const trail = Array.from({ length: TRAIL }, () => new Vector4(0, 0, 0, 0))
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uScene: { value: target.texture },
      uAspect: { value: new Vector2(1, 1) },
      uTime: { value: 0 },
      uFlight: { value: 0 },
      uTrail: { value: trail },
    },
  })
  const geometry = new PlaneGeometry(2, 2)
  const quad = new Mesh(geometry, material)
  quad.frustumCulled = false
  const screen = new Scene()
  screen.add(quad)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const size = new Vector2()
  let slot = 0

  return {
    /** One step of the pointer in screen units (0..1, y up); old steps fade out. */
    smear(x, y, dx, dy) {
      for (const point of trail) {
        point.z *= 0.93
        point.w *= 0.93
      }
      if (Math.hypot(dx, dy) < 0.0008) return
      slot = (slot + 1) % TRAIL
      const limit = (value) => Math.max(-0.035, Math.min(0.035, value * 0.9))
      trail[slot].set(x, y, limit(dx), limit(dy))
    },
    /** Compiles every shader off the main thread, for the target they will draw into. */
    prepare(renderer, scene, view) {
      renderer.setRenderTarget(target)
      const ready = renderer.compileAsync(scene, view)
      renderer.setRenderTarget(null)
      return Promise.all([ready, renderer.compileAsync(screen, camera)])
    },
    render(renderer, scene, view, time, flight) {
      renderer.getDrawingBufferSize(size)
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y)
      material.uniforms.uAspect.value.set(size.x / Math.max(1, size.y), 1)
      material.uniforms.uTime.value = time
      material.uniforms.uFlight.value = flight
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene, view)
      renderer.setRenderTarget(null)
      renderer.render(screen, camera)
    },
    dispose() {
      target.dispose()
      material.dispose()
      geometry.dispose()
    },
  }
}
