/**
 * BIP-329 label helpers for the watch-only Bitcoin view.
 * Pure functions only: no DOM, no storage, no network, no logging of label values.
 * Supported Phase 1 types: tx, addr, output (UTXO coin labels are `txid:vout`).
 */
const TXID_RE = /^[0-9a-f]{64}$/
const ADDR_RE = /^[A-Za-z0-9]{14,90}$/
const SUPPORTED = new Set(['tx', 'addr', 'output'])

function normalizeRef(type, ref) {
  if (typeof ref !== 'string') return null
  const value = ref.trim()
  if (type === 'tx') {
    const id = value.toLowerCase()
    return TXID_RE.test(id) ? id : null
  }
  if (type === 'output') {
    const match = /^([0-9a-fA-F]{64}):(\d+)$/.exec(value)
    if (!match) return null
    const vout = Number(match[2])
    if (!Number.isSafeInteger(vout) || vout < 0) return null
    return `${match[1].toLowerCase()}:${vout}`
  }
  if (type === 'addr') return ADDR_RE.test(value) ? value : null
  return null
}

export function isValidLabelType(type) {
  return typeof type === 'string' && SUPPORTED.has(type)
}

export function normalizeLabelRef(type, ref) {
  return normalizeRef(type, ref)
}

export function labelKey(type, ref) {
  return `${type}\u0000${normalizeRef(type, ref) ?? ''}`
}

function cleanOrigin(origin) {
  if (typeof origin !== 'string') return undefined
  const value = origin.trim()
  return value ? value : undefined
}

/**
 * Parse BIP-329 newline-delimited JSON. Returns labels de-duplicated by type+ref
 * (later lines win) and line-number errors that never include label contents.
 */
export function parseBip329(text) {
  const labels = new Map()
  const errors = []
  if (typeof text !== 'string') return { labels: [], errors: [{ line: 1, reason: 'Expected text' }] }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  lines.forEach((rawLine, i) => {
    const line = rawLine.trim()
    if (!line) return
    const lineNo = i + 1
    let obj
    try {
      obj = JSON.parse(line)
    } catch {
      errors.push({ line: lineNo, reason: 'Not valid JSON' })
      return
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      errors.push({ line: lineNo, reason: 'Expected a JSON object' })
      return
    }
    if (!isValidLabelType(obj.type)) {
      errors.push({ line: lineNo, reason: 'Unsupported label type' })
      return
    }
    const ref = normalizeRef(obj.type, obj.ref)
    if (!ref) {
      errors.push({
        line: lineNo,
        reason: obj.type === 'tx' ? 'Invalid transaction id' : obj.type === 'output' ? 'Invalid output reference' : 'Invalid address',
      })
      return
    }
    if (typeof obj.label !== 'string') {
      errors.push({ line: lineNo, reason: 'Missing label' })
      return
    }
    const label = obj.label.trim()
    if (!label) {
      errors.push({ line: lineNo, reason: 'Missing label' })
      return
    }
    if (obj.origin !== undefined && typeof obj.origin !== 'string') {
      errors.push({ line: lineNo, reason: 'Invalid origin' })
      return
    }
    const out = { type: obj.type, ref, label }
    const origin = cleanOrigin(obj.origin)
    if (origin) out.origin = origin
    labels.set(`${obj.type}\u0000${ref}`, out)
  })
  return { labels: [...labels.values()], errors }
}

/** Export labels as canonical BIP-329 newline-delimited JSON (one object per line). */
export function exportBip329(labels) {
  const map = new Map()
  for (const raw of Array.isArray(labels) ? labels : []) {
    if (!raw || typeof raw !== 'object') continue
    if (!isValidLabelType(raw.type)) continue
    const ref = normalizeRef(raw.type, raw.ref)
    if (!ref || typeof raw.label !== 'string' || !raw.label.trim()) continue
    const out = { type: raw.type, ref, label: raw.label.trim() }
    const origin = cleanOrigin(raw.origin)
    if (origin) out.origin = origin
    map.set(`${raw.type}\u0000${ref}`, out)
  }
  const order = { tx: 0, addr: 1, output: 2 }
  const sorted = [...map.values()].sort(
    (a, b) => order[a.type] - order[b.type] || a.ref.localeCompare(b.ref),
  )
  if (!sorted.length) return ''
  return `${sorted.map((l) => JSON.stringify(l)).join('\n')}\n`
}

/** Look up a label by type + ref (refs are normalized; txid/output case-insensitive). */
export function findLabel(labels, type, ref) {
  if (!isValidLabelType(type)) return null
  const wanted = normalizeRef(type, ref)
  if (!wanted) return null
  for (const raw of Array.isArray(labels) ? labels : []) {
    if (!raw || raw.type !== type || typeof raw.label !== 'string') continue
    if (normalizeRef(type, raw.ref) === wanted) return raw.label.trim() || null
  }
  return null
}

/** Add/update a label. An empty label removes it. Returns a new array; never mutates input. */
export function setLabel(labels, input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid label')
  if (!isValidLabelType(input.type)) throw new Error('Unsupported label type')
  const ref = normalizeRef(input.type, input.ref)
  if (!ref) throw new Error('Invalid label reference')
  const base = Array.isArray(labels) ? labels.filter((l) => l && !(l.type === input.type && normalizeRef(l.type, l.ref) === ref)) : []
  if (typeof input.label !== 'string') throw new Error('Missing label')
  const label = input.label.trim()
  if (!label) return base
  const next = { type: input.type, ref, label }
  const origin = cleanOrigin(input.origin)
  if (origin) next.origin = origin
  return [...base, next]
}

export function removeLabel(labels, type, ref) {
  if (!isValidLabelType(type)) return Array.isArray(labels) ? [...labels] : []
  const wanted = normalizeRef(type, ref)
  if (!wanted) return Array.isArray(labels) ? [...labels] : []
  return (Array.isArray(labels) ? labels : []).filter(
    (l) => !(l && l.type === type && normalizeRef(l.type, l.ref) === wanted),
  )
}

/** All labels that can apply to one UTXO: direct coin (output) label, address label, tx label. */
export function utxoLabels(labels, utxo) {
  if (!utxo || typeof utxo !== 'object') return { output: null, address: null, tx: null }
  const txid = typeof utxo.txid === 'string' ? utxo.txid.toLowerCase() : ''
  const vout = Number.isInteger(utxo.vout) && utxo.vout >= 0 ? utxo.vout : null
  return {
    output: vout === null ? null : findLabel(labels, 'output', `${txid}:${vout}`),
    address: typeof utxo.address === 'string' && utxo.address ? findLabel(labels, 'addr', utxo.address) : null,
    tx: txid ? findLabel(labels, 'tx', txid) : null,
  }
}

/** Best coin label for a UTXO: output label first, then address label, then tx label. */
export function utxoCoinLabel(labels, utxo) {
  const found = utxoLabels(labels, utxo)
  return found.output ?? found.address ?? found.tx ?? null
}


/**
 * Auto-label outputs of a broadcast transaction in BIP-329: recipient outputs
 * become "Sent" and wallet change outputs become "Change". Existing output
 * labels are preserved; the input array is never mutated.
 */
export function autoLabelOutputs(labels, txid, outputs) {
  let next = Array.isArray(labels) ? [...labels] : []
  if (typeof txid !== 'string' || !/^[0-9a-fA-F]{64}$/.test(txid)) return next
  const id = txid.toLowerCase()
  for (const output of Array.isArray(outputs) ? outputs : []) {
    if (!output || !Number.isSafeInteger(output.vout) || output.vout < 0) continue
    const ref = `${id}:${output.vout}`
    if (findLabel(next, 'output', ref)) continue
    const label = output.role === 'change' ? 'Change' : 'Sent'
    next = setLabel(next, { type: 'output', ref, label })
  }
  return next
}
