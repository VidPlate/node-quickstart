// Offline tests: the quick start runs against a local mock of the API (test/mock-vidplate.mjs). No real API calls.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webhooks } from '@vidplate/api'
import { startMockVidPlate } from './mock-vidplate.mjs'
import { createClient, run } from '../src/render.mjs'
import { createWebhookServer } from '../src/webhook-server.mjs'

const fields = JSON.stringify({ HEADLINE: 'Something new is here' })
const args = ['--template', 'tpl_example', '--format', 'story_9x16', '--duration', '10', '--fields', fields]

test('renders a template, polls until completed and prints the download links', async () => {
    const mock = await startMockVidPlate()
    try {
        const lines = []
        const env = { VIDPLATE_API_KEY: mock.apiKey, VIDPLATE_API_BASE_URL: mock.baseUrl }
        const { render, outputs } = await run(args, env, { log: (l) => lines.push(l), waitOptions: { intervalMs: 10 } })
        assert.equal(render.status, 'completed')
        assert.equal(outputs.length, 1)
        assert.match(outputs[0].download_url, /\/files\/out_[0-9a-f]+\/.+\.mp4/)

        const create = mock.requests.find((r) => r.method === 'POST' && r.path === '/v1/renders')
        assert.ok(create.headers['idempotency-key'], 'sends an Idempotency-Key')
        assert.equal(create.headers.authorization, `Bearer ${mock.apiKey}`)
        assert.deepEqual(create.body.outputs, [{ format: 'story_9x16', duration_seconds: 10 }])
        assert.deepEqual(create.body.fields, { HEADLINE: 'Something new is here' })
        assert.ok(mock.requests.some((r) => r.path === '/v1/renders/estimate'), 'estimates first')
        assert.ok(lines.some((l) => l.startsWith('story_9x16: http')))
    } finally {
        await mock.close()
    }
})

test('--no-wait creates the render and returns straight away', async () => {
    const mock = await startMockVidPlate()
    try {
        const env = { VIDPLATE_API_KEY: mock.apiKey, VIDPLATE_API_BASE_URL: mock.baseUrl }
        const { render } = await run([...args, '--no-wait'], env, { log: () => {} })
        assert.equal(render.status, 'queued')
        assert.equal(mock.requests.filter((r) => r.method === 'GET').length, 0)
    } finally {
        await mock.close()
    }
})

test('refuses to run without a template, format or duration', async () => {
    const env = { VIDPLATE_API_KEY: 'vpk_test_mock', VIDPLATE_API_BASE_URL: 'http://127.0.0.1:9/v1' }
    await assert.rejects(run([], env, { log: () => {} }), /VIDPLATE_TEMPLATE_ID/)
    await assert.rejects(run(['--template', 'tpl_x'], env, { log: () => {} }), /VIDPLATE_FORMAT/)
    await assert.rejects(run(['--template', 'tpl_x', '--format', 'f'], env, { log: () => {} }), /VIDPLATE_DURATION_SECONDS/)
})

test('webhook server accepts a signed render.completed and fetches the outputs; rejects bad signatures', async () => {
    const mock = await startMockVidPlate({ pollsUntilDone: 1 })
    const secret = 'whsec_test_known_secret'
    const client = createClient({ VIDPLATE_API_KEY: mock.apiKey, VIDPLATE_API_BASE_URL: mock.baseUrl })
    const created = await client.createRender({ template_id: 'tpl_example', outputs: [{ format: 'story_9x16', duration_seconds: 10 }] })
    await client.getRender(created.id) // the mock completes it on the first poll

    let resolveLogged
    const logged = new Promise((resolve) => { resolveLogged = resolve })
    const lines = []
    const server = createWebhookServer({ secret, client, log: (l) => { lines.push(l); if (l.startsWith('story_9x16:')) resolveLogged() } })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${server.address().port}/vidplate/webhooks`
    try {
        const body = JSON.stringify({ id: 'evt_1', type: 'render.completed', created_at: new Date().toISOString(), api_version: 'v1', data: { render: { id: created.id, status: 'completed' } } })

        const bad = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'VidPlate-Signature': webhooks.sign(body, 'whsec_wrong') } })
        assert.equal(bad.status, 400)

        const old = await fetch(url, { method: 'POST', body, headers: { 'VidPlate-Signature': webhooks.sign(body, secret, Math.floor(Date.now() / 1000) - 3600) } })
        assert.equal(old.status, 400, 'rejects a timestamp outside the 5 minute tolerance')

        // Built by hand, the same way VidPlate signs: HMAC-SHA256 of "{t}.{raw body}" keyed with the secret.
        const { createHmac } = await import('node:crypto')
        const t = Math.floor(Date.now() / 1000)
        const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
        const good = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'VidPlate-Signature': `t=${t},v1=${v1}` } })
        assert.equal(good.status, 200)
        await logged
        assert.ok(lines.includes(`Event render.completed for ${created.id}`))
        assert.ok(lines.some((l) => /^story_9x16: http/.test(l)))
    } finally {
        server.closeAllConnections?.()
        await new Promise((resolve) => server.close(resolve))
        await mock.close()
    }
})
