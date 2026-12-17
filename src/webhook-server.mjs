// A tiny webhook receiver (Node's own http module, no framework). It checks the VidPlate-Signature header against
// the raw body, answers quickly, and on render.completed asks the API for the download links.
//
//   VIDPLATE_WEBHOOK_SECRET=whsec_... node src/webhook-server.mjs      listens on PORT (default 3000)
//
// VidPlate must be able to reach it: deploy it, or use a tunnel while you test, and add the public URL as a
// webhook endpoint (POST /webhook-endpoints) subscribed to render.completed and render.failed.
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { SIGNATURE_HEADER, webhooks } from '@vidplate/api'
import { createClient } from './render.mjs'

export function createWebhookServer({ secret, client, log = console.log, path = '/vidplate/webhooks' }) {
    if (!secret) throw new Error('Set VIDPLATE_WEBHOOK_SECRET to the endpoint secret (whsec_...).')
    const seen = new Set() // de-duplicate on event.id (use your database in production)

    return createServer(async (req, res) => {
        if (req.method !== 'POST' || req.url !== path) { res.writeHead(404).end(); return }
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const raw = Buffer.concat(chunks) // the exact bytes VidPlate sent: never re-serialise before verifying

        let event
        try {
            event = webhooks.constructEvent(raw, req.headers[SIGNATURE_HEADER.toLowerCase()], secret)
        } catch {
            res.writeHead(400).end('Bad signature')
            return
        }
        res.writeHead(200).end() // answer within 10 seconds, then do the work
        if (seen.has(event.id)) return
        seen.add(event.id)

        const render = event.data?.render
        log(`Event ${event.type} for ${render?.id ?? 'unknown'}`)
        if (event.type === 'render.completed' && render?.id && client) {
            // Events carry IDs and statuses only, never download URLs: fetch them now.
            const outputs = await client.listRenderOutputs(render.id, { expires_in: 3600 })
            for (const output of outputs.data ?? []) log(`${output.format}: ${output.download_url}`)
        }
    })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const port = Number(process.env.PORT || 3000)
    const server = createWebhookServer({ secret: process.env.VIDPLATE_WEBHOOK_SECRET, client: createClient() })
    server.listen(port, () => console.log(`Listening on http://localhost:${port}/vidplate/webhooks`))
}
