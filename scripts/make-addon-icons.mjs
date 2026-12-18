// Draws the SigFree add-on icons: a rounded dark tile with a blue pen-stroke signature.
// Plain Node, no packages: the picture is computed pixel by pixel, then saved as PNG with zlib.
// Run: node scripts/make-addon-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const TILE = [0x13, 0x14, 0x16]
const INK = [0x52, 0xa2, 0xc4]
const SIZES = [16, 32, 48, 128]
const out = new URL('../extension/icons/', import.meta.url)

// The signature, in a 0..1 box: one smooth stroke with two loops, then a tail that sweeps back
// under itself as an underline. Small icons use a simpler stroke so it stays readable.
function stroke(simple) {
  const pts = []
  const loops = simple ? 2 : 3
  const steps = 400
  const end = Math.PI * (2 * loops + 0.9)
  for (let i = 0; i <= steps; i++) {
    const t = -0.55 * Math.PI + (end + 0.55 * Math.PI) * (i / steps)
    // Prolate cycloid: the pen moves right while it circles, which draws cursive loops.
    const fade = 1 - 0.3 * (i / steps)
    const y = -1.6 * Math.cos(t) * fade - 0.35 * t / Math.PI
    // Lean the letters right, like handwriting.
    const x = t - 1.6 * Math.sin(t) - 0.55 * y
    pts.push([x, y])
  }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const box = { left: 0.17, right: 0.83, top: 0.24, bottom: simple ? 0.6 : 0.6 }
  const main = pts.map(([x, y]) => [
    box.left + (x - minX) / (maxX - minX) * (box.right - box.left),
    box.top + (y - minY) / (maxY - minY) * (box.bottom - box.top),
  ])
  // Underline flourish: a gentle curve under the loops.
  const under = []
  for (let i = 0; i <= 80; i++) {
    const u = i / 80
    under.push([0.18 + 0.64 * u, (simple ? 0.74 : 0.72) + 0.045 * Math.sin(Math.PI * u) - 0.05 * u])
  }
  return [main, under]
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  const x = ax + t * dx - px, y = ay + t * dy - py
  return Math.sqrt(x * x + y * y)
}

function draw(size) {
  const simple = size <= 32
  const lines = stroke(simple).map(line => line.map(([x, y]) => [x * size, y * size]))
  const half = Math.max(size * 0.036, simple ? 0.95 : 0.8)
  const radius = size * 0.22
  const ss = 4 // 4 x 4 samples per pixel for smooth edges
  const px = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let tile = 0, ink = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const fx = x + (sx + 0.5) / ss, fy = y + (sy + 0.5) / ss
          // Rounded square tile.
          const cx = Math.max(radius - fx, 0, fx - (size - radius))
          const cy = Math.max(radius - fy, 0, fy - (size - radius))
          if (cx * cx + cy * cy > radius * radius) continue
          tile++
          let best = Infinity
          for (const line of lines) {
            for (let i = 1; i < line.length && best > half; i++) {
              const [ax, ay] = line[i - 1], [bx, by] = line[i]
              if (Math.abs(ax - fx) > half + 4 && Math.abs(bx - fx) > half + 4) continue
              best = Math.min(best, segDist(fx, fy, ax, ay, bx, by))
            }
          }
          if (best <= half) ink++
        }
      }
      const n = ss * ss
      const a = tile / n
      const k = tile ? ink / tile : 0
      const i = (y * size + x) * 4
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(TILE[c] + (INK[c] - TILE[c]) * k)
      px[i + 3] = Math.round(a * 255)
    }
  }
  return png(size, px)
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
  return Buffer.concat([len, body, sum])
}
function png(size, rgba) {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4)
  head[8] = 8; head[9] = 6 // 8-bit RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

mkdirSync(out, { recursive: true })
for (const size of SIZES) writeFileSync(new URL(`icon${size}.png`, out), draw(size))
console.log('Icons written:', SIZES.map(s => `icon${s}.png`).join(', '))
