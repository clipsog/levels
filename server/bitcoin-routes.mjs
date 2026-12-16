/**
 * Bitcoin watch-only API routes. Localhost only and guarded like the other
 * local-only routes: loopback socket + local page Origin + `x-levels: 1`.
 * Never logs descriptors, addresses, amounts or changesets.
 */
import { isLoopback } from './linked.mjs'
import { publicEsploraSettings, writeEsploraSettings, clearEsploraSettings, readEsploraSettings } from './bitcoin-settings.mjs'
import { setupWatchWallet, syncWatchWallet, NOT_CONFIGURED_MSG } from './bitcoin.mjs'
import {
  broadcastSignedPsbt,
  buildSendPsbt,
  fetchFeeEstimates,
  isMainnetDisabledError,
  verifySignedPsbt,
} from './bitcoin-send.mjs'

function guard(req, res, next) {
  const origin = req.get('origin')
  const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)
  if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
    res.status(403).json({ error: 'only available from Levels on this Mac' })
    return
  }
  next()
}

const BACKEND_ERROR = /^Could not sync with the Bitcoin backend/

export function registerBitcoinRoutes(app) {
  app.get('/api/bitcoin/settings', guard, (_req, res) => {
    res.json(publicEsploraSettings())
  })

  app.put('/api/bitcoin/settings', guard, (req, res) => {
    try {
      const settings = writeEsploraSettings({
        url: req.body?.url,
        allowMainnetSend: req.body?.allowMainnetSend,
      })
      res.json(settings)
    } catch (err) {
      res.status(400).json({ error: String(err?.message ?? 'Enter a valid Esplora backend URL (http:// or https://).') })
    }
  })

  app.delete('/api/bitcoin/settings', guard, (_req, res) => {
    res.json(clearEsploraSettings())
  })

  app.post('/api/bitcoin/setup', guard, (req, res) => {
    try {
      const wallet = setupWatchWallet({
        descriptor: req.body?.descriptor,
        changeDescriptor: req.body?.changeDescriptor,
        network: req.body?.network,
      })
      res.json({ ok: true, wallet })
    } catch (err) {
      res.status(400).json({ error: String(err?.message ?? 'Could not read that descriptor.') })
    }
  })

  app.get('/api/bitcoin/fee-estimates', guard, async (_req, res) => {
    const settings = readEsploraSettings()
    if (!settings) {
      res.json({ ok: false, code: 'not-configured', error: NOT_CONFIGURED_MSG })
      return
    }
    try {
      const rates = await fetchFeeEstimates({ backendUrl: settings.url })
      res.json({ ok: true, rates })
    } catch (err) {
      res.status(502).json({ error: String(err?.message ?? 'Could not fetch fee estimates from the Bitcoin backend.') })
    }
  })

  app.post('/api/bitcoin/send/build', guard, (req, res) => {
    const settings = readEsploraSettings()
    try {
      const draft = buildSendPsbt({
        descriptor: req.body?.descriptor,
        changeDescriptor: req.body?.changeDescriptor,
        network: req.body?.network,
        changesetJson: req.body?.changesetJson ?? null,
        recipients: req.body?.recipients,
        selectedOutpoints: req.body?.selectedOutpoints ?? null,
        feeRateSatVb: req.body?.feeRateSatVb,
        allowMainnetSend: settings?.allowMainnetSend === true,
      })
      res.json({ ok: true, draft })
    } catch (err) {
      const message = String(err?.message ?? 'Could not build that transaction.')
      res.status(isMainnetDisabledError(message) ? 403 : 400).json({ error: message })
    }
  })

  app.post('/api/bitcoin/send/verify', guard, (req, res) => {
    const settings = readEsploraSettings()
    try {
      const verified = verifySignedPsbt({
        network: req.body?.network,
        descriptor: req.body?.descriptor,
        changeDescriptor: req.body?.changeDescriptor,
        unsignedPsbtBase64: req.body?.unsignedPsbtBase64,
        signedPsbtBase64: req.body?.signedPsbtBase64,
        allowMainnetSend: settings?.allowMainnetSend === true,
      })
      res.json({ ok: true, ...verified })
    } catch (err) {
      const message = String(err?.message ?? 'Could not verify that signed PSBT.')
      res.status(isMainnetDisabledError(message) ? 403 : 400).json({ error: message })
    }
  })

  app.post('/api/bitcoin/send/broadcast', guard, async (req, res) => {
    const settings = readEsploraSettings()
    if (!settings) {
      res.json({ ok: false, code: 'not-configured', error: NOT_CONFIGURED_MSG })
      return
    }
    try {
      const broadcast = await broadcastSignedPsbt({
        network: req.body?.network,
        descriptor: req.body?.descriptor,
        changeDescriptor: req.body?.changeDescriptor,
        unsignedPsbtBase64: req.body?.unsignedPsbtBase64,
        signedPsbtBase64: req.body?.signedPsbtBase64,
        backendUrl: settings.url,
        allowMainnetSend: settings.allowMainnetSend === true,
        confirm: req.body?.confirm === true,
      })
      res.json({ ok: true, ...broadcast })
    } catch (err) {
      const message = String(err?.message ?? 'Could not broadcast that transaction.')
      const status = isMainnetDisabledError(message)
        ? 403
        : message.startsWith('Could not broadcast the transaction through the Bitcoin backend.')
          ? 502
          : 400
      res.status(status).json({ error: message })
    }
  })

  app.post('/api/bitcoin/sync', guard, async (req, res) => {
    const settings = readEsploraSettings()
    if (!settings) {
      res.json({
        ok: false,
        code: 'not-configured',
        error: 'No Bitcoin backend is configured yet. Add an Esplora URL in Bitcoin settings first.',
      })
      return
    }
    try {
      const wallet = await syncWatchWallet({
        descriptor: req.body?.descriptor,
        changeDescriptor: req.body?.changeDescriptor,
        network: req.body?.network,
        changesetJson: req.body?.changesetJson ?? null,
        backendUrl: settings.url,
        stopGap: req.body?.stopGap,
        parallelRequests: req.body?.parallelRequests,
      })
      res.json({ ok: true, wallet })
    } catch (err) {
      const message = String(err?.message ?? 'Could not sync with the Bitcoin backend.')
      const status = BACKEND_ERROR.test(message) ? 502 : 400
      res.status(status).json({ error: message })
    }
  })
}
