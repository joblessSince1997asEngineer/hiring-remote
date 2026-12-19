#!/usr/bin/env node
/**
 * Local stand-ins for the outside services the website talks to, so the mobile
 * API can be tested end to end without real accounts and without touching
 * production data:
 *
 *   :4010  PayPal REST API   (OAuth token, create order, approve page, capture)
 *   :4020  Supabase Storage  (upload, signed URLs, signed upload URLs, list, delete)
 *   :4030  Resend email API  (POST /emails; sent emails can be read back)
 *
 * Everything is kept in memory. Inspect with:
 *   GET http://127.0.0.1:4020/__debug/files
 *   GET http://127.0.0.1:4030/__debug/emails      (DELETE clears)
 *
 * Point the website at them with these environment variables:
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4020   SUPABASE_SERVICE_ROLE_KEY=anything
 *   RESEND_BASE_URL=http://127.0.0.1:4030            RESEND_API_KEY=re_anything
 *   NEXT_PUBLIC_PAYPAL_CLIENT_ID=anything             PAYPAL_CLIENT_SECRET=anything
 * PayPal's address is hard-coded in lib/paypal.ts and lib/mobile-api/paypal.ts:
 * in your throwaway copy, replace https://api-m.sandbox.paypal.com with http://127.0.0.1:4010.
 *
 * Usage: node tests/mobile-api/fake-services.mjs
 */
import http from 'node:http'
import { randomUUID } from 'node:crypto'

const PAYPAL_PORT = Number(process.env.FAKE_PAYPAL_PORT || 4010)
const STORAGE_PORT = Number(process.env.FAKE_STORAGE_PORT || 4020)
const RESEND_PORT = Number(process.env.FAKE_RESEND_PORT || 4030)

const readBody = req =>
  new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

function serve(port, name, handler) {
  http
    .createServer(async (req, res) => {
      try {
        await handler(req, res, new URL(req.url, `http://127.0.0.1:${port}`))
      } catch (err) {
        console.error(`[${name}]`, err)
        json(res, 500, { error: String(err) })
      }
    })
    .listen(port, '127.0.0.1', () => console.log(`fake ${name} listening on http://127.0.0.1:${port}`))
}

// ── PayPal ──────────────────────────────────────────────────────────────────
const orders = new Map()

serve(PAYPAL_PORT, 'paypal', async (req, res, url) => {
  const p = url.pathname
  if (req.method === 'POST' && p === '/v1/oauth2/token') {
    return json(res, 200, { access_token: `fake-token-${randomUUID()}`, token_type: 'Bearer', expires_in: 32400 })
  }
  if (req.method === 'POST' && p === '/v2/checkout/orders') {
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    const id = `FAKE${randomUUID().replace(/-/g, '').slice(0, 13).toUpperCase()}`
    const unit = body.purchase_units?.[0] ?? {}
    orders.set(id, { id, status: 'CREATED', unit, context: body.application_context ?? {} })
    return json(res, 201, {
      id,
      status: 'CREATED',
      links: [
        { href: `http://127.0.0.1:${PAYPAL_PORT}/v2/checkout/orders/${id}`, rel: 'self', method: 'GET' },
        { href: `http://127.0.0.1:${PAYPAL_PORT}/checkoutnow?token=${id}`, rel: 'approve', method: 'GET' },
      ],
    })
  }
  // The payer's browser: approving sends them to return_url, cancelling to cancel_url.
  if (req.method === 'GET' && (p === '/checkoutnow' || p === '/checkoutnow/cancel')) {
    const order = orders.get(url.searchParams.get('token'))
    if (!order) return json(res, 404, { error: 'unknown order' })
    const cancel = p.endsWith('/cancel')
    if (!cancel) order.status = 'APPROVED'
    const target = cancel ? order.context.cancel_url : order.context.return_url
    if (!target) return json(res, 200, { approved: !cancel, note: 'order has no return_url' })
    const next = new URL(target)
    next.searchParams.set('token', order.id)
    if (!cancel) next.searchParams.set('PayerID', 'FAKEPAYER123')
    res.writeHead(302, { Location: next.toString() })
    return res.end()
  }
  const capture = /^\/v2\/checkout\/orders\/([^/]+)\/capture$/.exec(p)
  if (req.method === 'POST' && capture) {
    const order = orders.get(capture[1])
    if (!order) return json(res, 404, { name: 'RESOURCE_NOT_FOUND', details: [{ issue: 'INVALID_RESOURCE_ID' }] })
    if (order.status === 'COMPLETED') {
      return json(res, 422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] })
    }
    if (order.status !== 'APPROVED') {
      return json(res, 422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_NOT_APPROVED' }] })
    }
    order.status = 'COMPLETED'
    return json(res, 201, {
      id: order.id,
      status: 'COMPLETED',
      purchase_units: [
        {
          reference_id: order.unit.reference_id,
          payments: { captures: [{ id: `CAP-${order.id}`, status: 'COMPLETED', amount: order.unit.amount }] },
        },
      ],
    })
  }
  json(res, 404, { error: `fake paypal: no route for ${req.method} ${p}` })
})

// ── Supabase Storage ────────────────────────────────────────────────────────
const files = new Map() // "bucket/path" -> { body, contentType }
const uploadTokens = new Map() // token -> "bucket/path"

serve(STORAGE_PORT, 'storage', async (req, res, url) => {
  const p = decodeURIComponent(url.pathname)
  if (p === '/__debug/files') {
    return json(res, 200, [...files].map(([key, f]) => ({ key, size: f.body.length, contentType: f.contentType })))
  }
  if (!p.startsWith('/storage/v1/')) return json(res, 404, { error: 'not storage' })
  const rest = p.slice('/storage/v1/'.length)
  let m

  if (req.method === 'POST' && (m = /^object\/sign\/(.+)$/.exec(rest))) {
    if (!files.has(m[1])) return json(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
    return json(res, 200, { signedURL: `/object/sign/${m[1]}?token=signed-${randomUUID()}` })
  }
  if (req.method === 'GET' && (m = /^object\/(?:sign|public)\/(.+)$/.exec(rest))) {
    const f = files.get(m[1])
    if (!f) return json(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
    res.writeHead(200, { 'Content-Type': f.contentType })
    return res.end(f.body)
  }
  if (req.method === 'POST' && (m = /^object\/upload\/sign\/(.+)$/.exec(rest))) {
    const token = `upload-${randomUUID()}`
    uploadTokens.set(token, m[1])
    return json(res, 200, { url: `/object/upload/sign/${m[1]}?token=${token}` })
  }
  if (req.method === 'PUT' && (m = /^object\/upload\/sign\/(.+)$/.exec(rest))) {
    const token = url.searchParams.get('token')
    if (uploadTokens.get(token) !== m[1]) return json(res, 400, { statusCode: '403', error: 'invalid_token', message: 'Invalid signature' })
    files.set(m[1], { body: await readBody(req), contentType: req.headers['content-type'] || 'application/octet-stream' })
    return json(res, 200, { Key: m[1] })
  }
  if (req.method === 'POST' && (m = /^object\/list\/([^/]+)$/.exec(rest))) {
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    const prefix = `${m[1]}/${body.prefix ? `${String(body.prefix).replace(/\/+$/, '')}/` : ''}`
    const out = [...files]
      .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
      .map(([key, f]) => ({ name: key.slice(prefix.length), id: key, metadata: { size: f.body.length, mimetype: f.contentType } }))
    return json(res, 200, out)
  }
  if (req.method === 'DELETE' && (m = /^object\/([^/]+)$/.exec(rest))) {
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    const removed = []
    for (const prefix of body.prefixes ?? []) {
      const key = `${m[1]}/${prefix}`
      if (files.delete(key)) removed.push({ name: prefix, bucket_id: m[1] })
    }
    return json(res, 200, removed)
  }
  if (req.method === 'POST' && (m = /^object\/(.+)$/.exec(rest))) {
    const key = m[1]
    if (files.has(key) && req.headers['x-upsert'] !== 'true') {
      return json(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
    }
    files.set(key, { body: await readBody(req), contentType: req.headers['content-type'] || 'application/octet-stream' })
    return json(res, 200, { Key: key, Id: randomUUID() })
  }
  json(res, 404, { error: `fake storage: no route for ${req.method} ${p}` })
})

// ── Resend ──────────────────────────────────────────────────────────────────
let emails = []

serve(RESEND_PORT, 'resend', async (req, res, url) => {
  if (url.pathname === '/__debug/emails') {
    if (req.method === 'DELETE') emails = []
    return json(res, 200, emails)
  }
  if (req.method === 'POST' && url.pathname === '/emails') {
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    const id = randomUUID()
    emails.push({ id, at: new Date().toISOString(), ...body })
    return json(res, 200, { id })
  }
  json(res, 404, { error: `fake resend: no route for ${req.method} ${url.pathname}` })
})
