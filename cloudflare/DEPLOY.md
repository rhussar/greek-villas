# Deploy Greek Villas

The live app is at [greek-villas.ronanhussar.workers.dev](https://greek-villas.ronanhussar.workers.dev).
GitHub holds the source. Cloudflare Workers serves the Vite assets and API. The
SQLite-backed Lookbook Durable Object stores listings, media and family votes.

```sh
npm ci
npm test
npm run deploy:cloudflare
```

The deploy command uses the project's `cf` version and the authenticated
Cloudflare account. Use `npm run dev:cloudflare -- --port 4187` for a local
Worker and database. The existing `npm run dev` runs the Node and Postgres-compatible
app locally.

The Worker uses `GREEK_VILLAS_OWNER_TOKEN`, `GREEK_VILLAS_RONAN_BOT_TOKEN` and
`GREEK_VILLAS_DAD_BOT_TOKEN`. Keep their values in Cloudflare Secrets. Each scout
uses its own credential as `GREEK_VILLAS_CLOUDFLARE_TOKEN` in Grok Vault and
sends it in `X-Ingest-Token`. The owner establishes a family session at
[`/owner`](https://greek-villas.ronanhussar.workers.dev/owner).
