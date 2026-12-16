import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinQRs, renderQRImage, splitQRs } from 'bbqr'

test('bbqr splits and joins PSBT bytes without alteration', () => {
  const input = new Uint8Array([
    0x70, 0x73, 0x62, 0x74, 0xff, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a,
  ])
  const { parts, version, encoding } = splitQRs(input, 'P')
  assert.ok(Array.isArray(parts) && parts.length > 0)
  assert.equal(typeof version, 'number')
  assert.ok(encoding === 'Z' || encoding === '2')
  const joined = joinQRs(parts)
  assert.equal(joined.fileType, 'P')
  assert.equal(joined.raw.length, input.length)
  let match = true
  for (let i = 0; i < input.length; i += 1) {
    if (joined.raw[i] !== input[i]) match = false
  }
  assert.equal(match, true)
})

test('bbqr renders stacked QR image in browser environments only', async () => {
  if (typeof document === 'undefined') return
  const input = new Uint8Array([0x70, 0x73, 0x62, 0x74, 0x01, 0x02, 0x03])
  const { parts, version } = splitQRs(input, 'P', { minSplit: 1, maxSplit: 10 })
  const buffer = await renderQRImage(parts, version, { mode: 'stacked', scale: 2, margin: 2 })
  assert.ok(buffer instanceof ArrayBuffer || ArrayBuffer.isView(buffer))
  const bytes = new Uint8Array(buffer)
  assert.ok(bytes.length > 0)
})
