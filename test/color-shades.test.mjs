import test from 'node:test'
import assert from 'node:assert/strict'

/** Test colorShades utility functions directly (standalone, no TS import). */

function parseHex(hex) {
  const h = hex.replace('#', '')
  if (h.length === 3) {
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
    }
  }
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  }
}

function formatHex(r, g, b) {
  const toHex = (n) => n.toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function lighten(hex, factor) {
  const { r, g, b } = parseHex(hex)
  return formatHex(
    Math.round(r + (255 - r) * factor),
    Math.round(g + (255 - g) * factor),
    Math.round(b + (255 - b) * factor),
  )
}

function darken(hex, factor) {
  const { r, g, b } = parseHex(hex)
  return formatHex(
    Math.round(r * (1 - factor)),
    Math.round(g * (1 - factor)),
    Math.round(b * (1 - factor)),
  )
}

function generateShades(hex, count) {
  if (count === 1) return [hex]
  const shades = []
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1)
    if (t <= 0.5) {
      shades.push(lighten(hex, 0.5 - t))
    } else {
      shades.push(darken(hex, (t - 0.5) * 2))
    }
  }
  return shades
}

test('colorShades: parseHex handles 6-digit hex', () => {
  const { r, g, b } = parseHex('#3ddc7a')
  assert.equal(r, 0x3d)
  assert.equal(g, 0xdc)
  assert.equal(b, 0x7a)
})

test('colorShades: parseHex handles 3-digit hex', () => {
  const { r, g, b } = parseHex('#abc')
  assert.equal(r, 0xaa)
  assert.equal(g, 0xbb)
  assert.equal(b, 0xcc)
})

test('colorShades: formatHex produces correct output', () => {
  assert.equal(formatHex(0x3d, 0xdc, 0x7a), '#3ddc7a')
  assert.equal(formatHex(0, 0, 0), '#000000')
  assert.equal(formatHex(255, 255, 255), '#ffffff')
})

test('colorShades: lighten makes color lighter', () => {
  const result = lighten('#000000', 0.5)
  assert.equal(result, '#808080')
})

test('colorShades: darken makes color darker', () => {
  const result = darken('#ffffff', 0.5)
  assert.equal(result, '#808080')
})

test('colorShades: generateShades returns count entries', () => {
  const shades = generateShades('#3ddc7a', 3)
  assert.equal(shades.length, 3)
})

test('colorShades: generateShades with count 1 returns original', () => {
  const shades = generateShades('#3ddc7a', 1)
  assert.deepEqual(shades, ['#3ddc7a'])
})

test('colorShades: generateShades produces light-to-dark gradient', () => {
  const shades = generateShades('#0000ff', 5)
  // First shade should be lighter than original
  const first = parseHex(shades[0])
  const last = parseHex(shades[shades.length - 1])
  // Last should be darker (lower values)
  assert.ok(last.r <= first.r || last.b <= first.b)
})

test('colorShades: generateShades middle is original color', () => {
  const shades = generateShades('#3ddc7a', 3)
  assert.equal(shades[1], '#3ddc7a')
})
