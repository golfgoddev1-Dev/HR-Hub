// What the courtyard is made of: the painted sky, the plaster grain, the rocks and
// the lotus. Everything is generated here once per scene, so no image or model file
// is ever downloaded.
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  EquirectangularReflectionMapping,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
  Euler,
} from 'three'
import { SKY, between, seeded } from './background-scene.js'

function paint(width, height, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext?.('2d')
  if (!context) return null
  draw(context)
  return new CanvasTexture(canvas)
}

/** A full panorama: blue overhead, pink at the horizon, soft flat clouds between. */
export function skyTexture() {
  const texture = paint(1024, 512, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, 512)
    for (const [at, colour] of SKY) gradient.addColorStop(at, colour)
    context.fillStyle = gradient
    context.fillRect(0, 0, 1024, 512)
    for (let index = 0; index < 90; index += 1) {
      const bank = Math.floor(index / 9)
      const x = between(bank * 7 + 1, 0, 1024) + between(index * 11 + 2, -70, 70)
      const y = between(bank * 5 + 3, 165, 240) + between(index * 13 + 4, -9, 9)
      const radius = between(index * 17 + 5, 16, 46)
      const warm = seeded(index * 19 + 6) > 0.5
      // Drawn twice, one width apart, so the seam of the panorama never shows.
      for (const shift of [0, x > 512 ? -1024 : 1024]) {
        context.save()
        context.translate(x + shift, y)
        context.scale(1.9, 0.42)
        const puff = context.createRadialGradient(0, 0, 0, 0, 0, radius)
        puff.addColorStop(0, warm ? 'rgba(255,238,240,0.5)' : 'rgba(255,250,252,0.42)')
        puff.addColorStop(1, 'rgba(255,240,244,0)')
        context.fillStyle = puff
        context.fillRect(-radius, -radius, radius * 2, radius * 2)
        context.restore()
      }
    }
  })
  if (!texture) return null
  texture.mapping = EquirectangularReflectionMapping
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** A soft round speck, so near dust is never a square. */
export function moteTexture() {
  return paint(32, 32, (context) => {
    const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.75)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 32, 32)
  })
}

/** Smooth noise that repeats every `period` cells, so the plaster tiles. */
function tileNoise(x, y, period, salt) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const ease = (t) => t * t * (3 - 2 * t)
  const at = (cx, cy) => seeded(((cx + period) % period) + ((cy + period) % period) * period + salt)
  const fx = ease(x - xi)
  const fy = ease(y - yi)
  const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * fx
  const low = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * fx
  return top + (low - top) * fy
}

/** Trowelled plaster: broad stains, medium swirls and a fine grain, all near white. */
export function plasterTexture() {
  const size = 256
  const texture = paint(size, size, (context) => {
    const image = context.createImageData(size, size)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const stain = tileNoise((x / size) * 4, (y / size) * 3, 4, 11)
        const swirl = tileNoise((x / size) * 16, (y / size) * 16, 16, 97)
        const grain = seeded(x * 3.1 + y * 271.7)
        const value = 196 + stain * 34 + swirl * 16 + grain * 9
        const at = (y * size + x) * 4
        image.data[at] = value
        image.data[at + 1] = value - 3
        image.data[at + 2] = value - 4
        image.data[at + 3] = 255
      }
    }
    context.putImageData(image, 0, 0)
  })
  if (!texture) return null
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  // Wall geometry carries world units as uv: one tile is six units wide.
  texture.repeat.set(1 / 6, 1 / 6)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** A worn boulder: a sphere pushed in and out by layered waves, flatter on top. */
export function rockGeometry(detail) {
  const geometry = new IcosahedronGeometry(1, detail)
  const at = geometry.attributes.position
  const point = new Vector3()
  for (let index = 0; index < at.count; index += 1) {
    point.fromBufferAttribute(at, index)
    const { x, y, z } = point
    const lump =
      Math.sin(x * 2.3 + 1.1) * Math.cos(z * 2.7) * 0.13 +
      Math.sin(y * 4.6 + x * 3.7) * 0.055 +
      Math.sin(z * 9.1 + x * 7.3) * Math.sin(y * 8.3) * 0.03
    point.multiplyScalar(1 + lump)
    at.setXYZ(index, point.x, point.y * 0.72, point.z)
  }
  geometry.computeVertexNormals()
  return geometry
}

/** A lily pad with its notch. */
export function padGeometry() {
  return new CircleGeometry(1, 28, 0.22, Math.PI * 2 - 0.44).rotateX(-Math.PI / 2)
}

/** One lotus: three rings of cupped petals, opening outwards, in one geometry. */
export function lotusGeometry() {
  const petal = new CircleGeometry(1, 10).toNonIndexed()
  const source = petal.attributes.position
  const matrix = new Matrix4()
  const point = new Vector3()
  const out = []
  for (const [count, lean, size] of [[9, 1.15, 0.5], [8, 0.72, 0.46], [6, 0.3, 0.4]]) {
    for (let index = 0; index < count; index += 1) {
      const turn = (index / count) * Math.PI * 2 + lean
      matrix.compose(
        new Vector3(0, 0, 0),
        new Quaternion().setFromEuler(new Euler(lean, turn, 0, 'YXZ')),
        new Vector3(size, size, size)
      )
      for (let vertex = 0; vertex < source.count; vertex += 1) {
        const x = source.getX(vertex) * 0.42
        const y = source.getY(vertex) + 1
        point.set(x, y, x * x * 1.2 - y * y * 0.09).applyMatrix4(matrix)
        out.push(point.x, point.y, point.z)
      }
    }
  }
  petal.dispose()
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(out), 3))
  geometry.computeVertexNormals()
  return geometry
}
