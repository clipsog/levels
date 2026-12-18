import test from 'node:test'
import assert from 'node:assert/strict'
import { computeReturnFromPoints } from '../src/components/holdings/quote.ts'

test('computeReturnFromPoints: positive return', () => {
  const points = [
    { t: 1000, price: 100 },
    { t: 2000, price: 110 },
  ]
  assert.equal(computeReturnFromPoints(points), 10)
})

test('computeReturnFromPoints: negative return', () => {
  const points = [
    { t: 1000, price: 100 },
    { t: 2000, price: 90 },
  ]
  assert.equal(computeReturnFromPoints(points), -10)
})

test('computeReturnFromPoints: zero return', () => {
  const points = [
    { t: 1000, price: 50 },
    { t: 2000, price: 50 },
  ]
  assert.equal(computeReturnFromPoints(points), 0)
})

test('computeReturnFromPoints: returns null for insufficient points', () => {
  assert.equal(computeReturnFromPoints([{ t: 1000, price: 100 }]), null)
  assert.equal(computeReturnFromPoints([]), null)
})

test('computeReturnFromPoints: returns null when first price is zero', () => {
  assert.equal(computeReturnFromPoints([{ t: 1000, price: 0 }, { t: 2000, price: 10 }]), null)
})

test('computeReturnFromPoints: handles large percentage swings', () => {
  const points = [
    { t: 1000, price: 10 },
    { t: 2000, price: 100 },
  ]
  assert.equal(computeReturnFromPoints(points), 900)
})
