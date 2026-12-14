/**
 * In-page code for the generic auto-connect provider. These functions are passed to
 * page.evaluate(), so they must be self-contained (no imports, no outer variables).
 * They only READ the page: no clicks, no typing, no network. Text leaves the page
 * only into this Node process (never to disk except learned selectors, which hold
 * no amounts).
 */

/**
 * Snapshot of the repeated structures on the page that contain money amounts.
 * Each group is a set of sibling elements with the same tag and classes (table rows,
 * list items, cards). For each group: a CSS selector that matches its members,
 * table headers (if any) and, per member, its text lines, table cells, link and the
 * classes of the element that shows each amount (sign hints like "credit"/"debit").
 *
 * opts.selector: only snapshot the members of this selector (sync time).
 */
export function pageSnapshot(opts = {}) {
  const MONEY = /\d[\d,.\s\u00a0\u202f]*[.,]\d{2}|\$\s?\d/
  const MAX_GROUPS = 80
  const MAX_ITEMS = 400
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return false
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none'
  }
  const stableClasses = (el) =>
    (typeof el.className === 'string' ? el.className : '')
      .split(/\s+/)
      .filter((c) => c && /^[A-Za-z_-][\w-]*$/.test(c) && !/\d{3,}|^(ng-|css-|sc-|jsx-|_)/.test(c) && c.length < 40)
      .sort()
      .slice(0, 3)
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, '\\$&'))
  const sig = (el) => el.tagName.toLowerCase() + stableClasses(el).map((c) => '.' + esc(c)).join('')
  const stableId = (el) => el.id && /^[A-Za-z][\w-]*$/.test(el.id) && !/\d{3,}/.test(el.id) && el.id.length < 50
  function cssPath(el) {
    const parts = []
    let cur = el
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && parts.length < 5) {
      if (stableId(cur)) {
        parts.unshift('#' + esc(cur.id))
        break
      }
      const tid = cur.getAttribute('data-testid') || ''
      if (tid && tid.length < 60 && /^[\w:.-]+$/.test(tid)) {
        parts.unshift(`${cur.tagName.toLowerCase()}[data-testid="${tid}"]`)
        break
      }
      parts.unshift(sig(cur))
      cur = cur.parentElement
    }
    return parts.join(' > ')
  }
  const lineText = (el) =>
    String(el.innerText ?? el.textContent ?? '')
      .split('\n')
      .map((l) => l.replace(/[\s\u00a0\u202f]+/g, ' ').trim())
      .filter(Boolean)
  // Text blocks: one line per visible text node run, so <span>date</span><span>name</span>
  // without whitespace between them still reads as separate lines.
  function textBlocks(el) {
    const out = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let lastParent = null
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent.replace(/[\s\u00a0\u202f]+/g, ' ').trim()
      if (!t) continue
      const parent = n.parentElement
      if (!parent || !visible(parent)) continue
      if (parent === lastParent && out.length) out[out.length - 1] += ' ' + t
      else out.push(t)
      lastParent = parent
      if (out.length >= 16) break
    }
    return out
  }
  function itemOf(el) {
    const blocks = textBlocks(el)
    const text = blocks.join('\n').slice(0, 600)
    const lines = blocks.slice(0, 16)
    let cells = null
    if (el.tagName === 'TR' || el.getAttribute('role') === 'row') {
      const cellEls = el.tagName === 'TR' ? [...el.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH') : [...el.querySelectorAll('[role="cell"], [role="gridcell"]')]
      cells = cellEls.map((c) => lineText(c).join(' ').slice(0, 200))
    }
    const link = el.tagName === 'A' ? el : el.querySelector('a[href]') || el.closest('a[href]')
    let href = ''
    let linkText = ''
    if (link) {
      try {
        const u = new URL(link.getAttribute('href'), location.href)
        if (u.protocol === 'https:' || u.protocol === 'http:') href = u.origin + u.pathname + u.search + u.hash
      } catch {
        href = ''
      }
      linkText = lineText(link).join(' ').slice(0, 120)
    }
    const amountClasses = []
    for (const node of el.querySelectorAll('*')) {
      if (node.children.length) continue
      const t = (node.textContent || '').trim()
      if (!t || t.length > 40 || !MONEY.test(t)) continue
      let cls = ''
      for (let c = node, i = 0; c && c !== el.parentElement && i < 3; c = c.parentElement, i++) {
        cls += ' ' + (typeof c.className === 'string' ? c.className : '') + ' ' + (c.getAttribute('aria-label') || '')
      }
      amountClasses.push(cls.trim().slice(0, 200))
      if (amountClasses.length >= 4) break
    }
    const txIdAttr = el.getAttribute('data-transaction-id') || el.getAttribute('data-txn-id') || el.getAttribute('data-id') || ''
    return { text, lines, cells, href, linkText, amountClasses, sourceTxId: txIdAttr.slice(0, 80) }
  }
  function headersFor(el) {
    const table = el.closest('table')
    if (table) {
      let ths = [...table.querySelectorAll('thead th, thead td')]
      if (!ths.length) {
        const first = table.querySelector('tr')
        if (first && first.querySelector('th')) ths = [...first.children]
      }
      return ths.map((th) => lineText(th).join(' ').slice(0, 80))
    }
    const grid = el.closest('[role="table"], [role="grid"]')
    if (grid) return [...grid.querySelectorAll('[role="columnheader"]')].map((h) => lineText(h).join(' ').slice(0, 80))
    return []
  }
  const passwordVisible = [...document.querySelectorAll('input[type="password"]')].some(visible)
  const LOGOUT = /^(sign ?out|log ?out|logout|signout|déconnexion|deconnexion|se déconnecter|se deconnecter|fermer la session|quitter)$/i
  const hasLogout = [...document.querySelectorAll('a, button, [role="button"], [role="menuitem"]')].some((el) => {
    const t = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
    return t.length < 40 && LOGOUT.test(t)
  })
  const base = { url: location.origin + location.pathname, host: location.hostname, title: document.title.slice(0, 120), lang: document.documentElement.lang || '', passwordVisible, hasLogout }

  if (opts.selector) {
    let els = []
    try {
      els = [...document.querySelectorAll(opts.selector)].filter(visible)
    } catch {
      els = []
    }
    const items = els.slice(0, MAX_ITEMS).map(itemOf)
    return { ...base, groups: [{ selector: opts.selector, count: els.length, headers: els[0] ? headersFor(els[0]) : [], items }] }
  }

  const groups = []
  const seenSelectors = new Set()
  const all = document.body ? document.body.querySelectorAll('*') : []
  let scanned = 0
  for (const parent of all) {
    if (++scanned > 8000 || groups.length >= MAX_GROUPS) break
    const kids = [...parent.children]
    if (!kids.length) continue
    const buckets = new Map()
    for (const k of kids) {
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG'].includes(k.tagName)) continue
      const s = sig(k)
      if (!buckets.has(s)) buckets.set(s, [])
      buckets.get(s).push(k)
    }
    for (const [s, members] of buckets) {
      const vis = members.filter(visible)
      if (!vis.length) continue
      const tag = vis[0].tagName
      const singleOk = tag === 'TR' || tag === 'LI' || tag === 'A' || vis[0].getAttribute('role') === 'row'
      if (vis.length < 2 && !singleOk) continue
      if (!vis.some((m) => MONEY.test(m.innerText || ''))) continue
      if (vis.every((m) => (m.innerText || '').length > 1500)) continue
      const selector = `${cssPath(parent)} > ${s}`
      if (seenSelectors.has(selector)) continue
      seenSelectors.add(selector)
      let count = vis.length
      try {
        count = [...document.querySelectorAll(selector)].filter(visible).length
      } catch {
        continue
      }
      groups.push({ selector, count, headers: headersFor(vis[0]), items: vis.slice(0, MAX_ITEMS).map(itemOf) })
    }
  }
  // Desjardins AccèsD lists each account as div.tuile-produit, one per section
  // (comptes, cartes, épargne). Those tiles are not siblings, so the sibling
  // grouping above misses them and instead catches a skeleton wrapper.
  const tiles = [...document.querySelectorAll('div.tuile-produit')].filter(visible)
  if (tiles.some((m) => MONEY.test(m.innerText || '')) && !seenSelectors.has('div.tuile-produit')) {
    groups.push({
      selector: 'div.tuile-produit',
      count: tiles.length,
      headers: [],
      items: tiles.slice(0, MAX_ITEMS).map(itemOf),
    })
  }
  const SAFE_NAV = /account|compte|summary|sommaire|overview|aperçu|apercu|my accounts|mes comptes|banking|home|accueil|activity|activit|transactions|history|historique/i
  const nav = []
  for (const a of document.querySelectorAll('a[href]')) {
    if (!visible(a)) continue
    const t = (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
    if (!t || t.length > 40 || !SAFE_NAV.test(t)) continue
    try {
      const u = new URL(a.getAttribute('href'), location.href)
      if (u.protocol !== 'https:') continue
      nav.push({ text: t, href: u.origin + u.pathname + u.search + u.hash })
    } catch {
      /* skip */
    }
    if (nav.length >= 20) break
  }
  return { ...base, groups, nav }
}

/** Light check used while waiting for sign-in: password field visible? sign-out control present? */
export function pageSignals(rowSelector) {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return !(r.width === 0 && r.height === 0)
  }
  const passwordVisible = [...document.querySelectorAll('input[type="password"]')].some(visible)
  const LOGOUT = /^(sign ?out|log ?out|logout|signout|déconnexion|deconnexion|se déconnecter|se deconnecter|fermer la session|quitter)$/i
  const hasLogout = [...document.querySelectorAll('a, button, [role="button"], [role="menuitem"]')].some((el) => {
    const t = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
    return t.length < 40 && LOGOUT.test(t)
  })
  let rows = 0
  if (rowSelector) {
    try {
      rows = [...document.querySelectorAll(rowSelector)].filter(visible).length
    } catch {
      rows = 0
    }
  }
  return { host: location.hostname, path: location.pathname, passwordVisible, hasLogout, rows }
}
