# VidPlate API: Node.js quick start

Render one of your own VidMotion video templates from Node.js with the official client, [`@vidplate/api`](https://www.npmjs.com/package/@vidplate/api), then get the MP4 download links in one of two ways:

- **Poll**: `src/render.mjs` estimates the render (a dry run), creates it, waits with `waitForRender()` and prints each output's signed `download_url`.
- **Webhook**: `src/render.mjs --no-wait` creates the render and exits; `src/webhook-server.mjs` (Node's own `http` module, no framework) verifies the `VidPlate-Signature` header on `render.completed` and then fetches the download links.

VidPlate renders templates you design yourself in VidMotion (video) and VidCanvas (images and print). Every workspace starts with two starter templates (Feature Drop, one video and one static) you can use to try this.

## Prerequisites

- Node.js 18 or newer.
- A VidPlate API account. The [Sandbox](https://vidplate.app/developers/docs/sandbox) is free for 30 days with no card: 1 video and 1 static template, 50 watermarked renders and 10 video minutes in total.
- A **Browser Node** online: a Windows or Mac computer with a graphics card, signed in at `https://vidplate.app/render-node` in Chrome or Edge with a node login from the console (Browser Nodes, Add a node), tab left open. Renders run there; until one is online a render waits as `waiting_for_node`. See [Set up a Browser Node](https://vidplate.app/developers/docs/browser-nodes).
- A **test key** (`vpk_test_...`) from the console. Keys are secret: call the API from a server or script only. It refuses browser requests.
- Your template's ID, one of its format keys and one of its durations. `GET /templates` lists IDs; `GET /templates/{template_id}/versions/{version}/schema` lists the fields, formats and durations.

## Set up

```sh
npm install
cp .env.example .env     # then fill it in (never commit .env)
```

| Variable | Needed for | Notes |
| --- | --- | --- |
| `VIDPLATE_API_KEY` | both | `vpk_test_...` or `vpk_live_...` |
| `VIDPLATE_API_BASE_URL` | both | Optional. Default `https://api.vidplate.app/v1` |
| `VIDPLATE_TEMPLATE_ID` | render | Or `--template tpl_...` |
| `VIDPLATE_FORMAT` | render | Or `--format story_9x16` (a format key of your template) |
| `VIDPLATE_DURATION_SECONDS` | render | Or `--duration 10` (one of the version's durations) |
| `VIDPLATE_FIELDS` / `VIDPLATE_FIELDS_FILE` | render | Field values as JSON, or a JSON file. Or `--fields '{...}'` / `--fields-file fields.json` |
| `VIDPLATE_WEBHOOK_SECRET` | webhook | The `whsec_...` secret shown when you create the endpoint |
| `PORT` | webhook | Default 3000 |

The scripts read the environment. To load `.env`, use Node's flag (Node 20.6 or newer): `node --env-file=.env src/render.mjs ...`, or export the variables in your shell.

## Run: poll

```sh
node --env-file=.env src/render.mjs --fields-file fields.json
```

Expected output (IDs and links will differ):

```
Estimate: 1 output(s), 1 Browser Node(s) online.
Created rnd_6729c0a1b2c3d4e5f6a7b8f2 (queued). https://vidplate.app/view-order/6729c0a1b2c3d4e5f6a7b8f2
  rendering 0/1
  completed 1/1
story_9x16: https://<bucket>.s3.eu-west-2.amazonaws.com/...?X-Amz-...
```

Links last one hour by default (`expires_in` takes 300 seconds to 7 days). Ask again for fresh links while the file is kept.

## Run: webhook

1. Start the receiver: `node --env-file=.env src/webhook-server.mjs` (listens on `http://localhost:3000/vidplate/webhooks`).
2. Make it reachable from the internet (deploy it, or use a tunnel while you test) and add a webhook endpoint for that URL, subscribed to `render.completed` and `render.failed` (console, or `POST /webhook-endpoints`). Put the secret it shows in `VIDPLATE_WEBHOOK_SECRET`.
3. Create a render without waiting: `node --env-file=.env src/render.mjs --fields-file fields.json --no-wait`.

When the render finishes, the receiver prints `Event render.completed for rnd_...` and the download links. It checks the HMAC-SHA256 of `{t}.{raw body}` in constant time and rejects timestamps more than 5 minutes old, using `webhooks.constructEvent()` from the client. Events carry IDs and statuses, never download URLs or field values.

## Test (offline)

```sh
npm test
```

The tests run the scripts against a small local mock of the API (`test/mock-vidplate.mjs`, response shapes from the OpenAPI document). They never call the real API, use no key and render nothing.

## Links

- Docs: https://vidplate.app/developers/docs
- Quick start: https://vidplate.app/developers/docs/quick-start
- API reference: https://vidplate.app/developers/docs/reference
- OpenAPI: https://api.vidplate.app/v1/openapi.json
- Try it in Postman: https://www.postman.com/vidplate/vidplate (fork the VidPlate API collection and environment, then set `api_key` to your test key)
- Webhooks: https://vidplate.app/developers/docs/webhooks

MIT licence. See `LICENSE`.
