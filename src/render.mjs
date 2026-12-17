// Render one of your VidMotion (video) templates with @vidplate/api, then wait for it and print the download links.
//
//   node src/render.mjs --template tpl_... --format story_9x16 --duration 10 --fields fields.json
//   node src/render.mjs ... --no-wait      create the render and exit: let the webhook server hear when it is done
//
// Every flag can come from the environment instead (see .env.example).
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { VidPlateClient, VidPlateError } from '@vidplate/api'

export const DEFAULT_BASE_URL = 'https://api.vidplate.app/v1'

export function createClient(env = process.env, overrides = {}) {
    if (!env.VIDPLATE_API_KEY) throw new Error('Set VIDPLATE_API_KEY to a vpk_test_... or vpk_live_... key.')
    return new VidPlateClient({ apiKey: env.VIDPLATE_API_KEY, baseUrl: env.VIDPLATE_API_BASE_URL || DEFAULT_BASE_URL, ...overrides })
}

/** Builds the POST /renders body from flags and environment variables. Nothing is assumed about your template. */
export async function buildRenderBody({ template, format, duration, fields, fieldsFile, externalId } = {}, env = process.env) {
    const templateId = template || env.VIDPLATE_TEMPLATE_ID
    const formatKey = format || env.VIDPLATE_FORMAT
    const durationSeconds = Number(duration || env.VIDPLATE_DURATION_SECONDS)
    if (!templateId) throw new Error('Pass --template tpl_... or set VIDPLATE_TEMPLATE_ID (GET /templates lists yours).')
    if (!formatKey) throw new Error("Pass --format or set VIDPLATE_FORMAT to one of the version's format keys (see its schema).")
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("Pass --duration or set VIDPLATE_DURATION_SECONDS to one of the version's durations.")

    let fieldValues = {}
    if (fieldsFile || env.VIDPLATE_FIELDS_FILE) fieldValues = JSON.parse(await readFile(fieldsFile || env.VIDPLATE_FIELDS_FILE, 'utf8'))
    else if (fields || env.VIDPLATE_FIELDS) fieldValues = JSON.parse(fields || env.VIDPLATE_FIELDS)

    return {
        template_id: templateId,
        template_version: 'latest',
        fields: fieldValues,
        outputs: [{ format: formatKey, duration_seconds: durationSeconds }],
        ...(externalId ? { external_id: externalId } : {}),
    }
}

export async function run(argv = process.argv.slice(2), env = process.env, { log = console.log, clientOptions = {}, waitOptions = {} } = {}) {
    const { values } = parseArgs({
        args: argv,
        options: {
            template: { type: 'string' }, format: { type: 'string' }, duration: { type: 'string' },
            fields: { type: 'string' }, 'fields-file': { type: 'string' }, 'external-id': { type: 'string' },
            'no-wait': { type: 'boolean', default: false },
        },
    })
    const client = createClient(env, clientOptions)
    const body = await buildRenderBody({ ...values, fieldsFile: values['fields-file'], externalId: values['external-id'] }, env)

    // 1. Dry run: every check, nothing created, no quota used.
    const estimate = await client.estimateRender(body)
    log(`Estimate: ${estimate.output_count} output(s), ${estimate.routing?.nodes_online ?? 0} Browser Node(s) online.`)
    for (const warning of estimate.warnings ?? []) log(`Warning: ${warning}`)

    // 2. Create it. The client sends an Idempotency-Key for you and reuses it on retries.
    const created = await client.createRender(body)
    log(`Created ${created.id} (${created.status}). ${created.app_url ?? ''}`.trim())
    if (values['no-wait']) return { render: created, outputs: [] }

    // 3. Poll until it finishes. A render waits (waiting_for_node) while none of your Browser Nodes is online.
    const render = await client.waitForRender(created.id, {
        intervalMs: 3000, timeoutMs: 15 * 60_000,
        onPoll: (r) => log(`  ${r.status} ${r.progress ? `${r.progress.completed}/${r.progress.total}` : ''}`.trimEnd()),
        ...waitOptions,
    })
    if (render.status !== 'completed') throw new Error(`Render ${render.id} ended as ${render.status}.`)

    // 4. Signed download links (default 1 hour). They need no Authorization header.
    const outputs = await client.listRenderOutputs(render.id, { expires_in: 3600 })
    for (const output of outputs.data ?? []) log(`${output.format}: ${output.download_url}`)
    return { render, outputs: outputs.data ?? [] }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    run().catch((err) => {
        if (err instanceof VidPlateError) console.error(`VidPlate API error ${err.status} ${err.code}: ${err.message} (request ${err.requestId})`)
        else console.error(err.message ?? err)
        process.exitCode = 1
    })
}
