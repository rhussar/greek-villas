# Greece House Scout

A quiet lookbook of shortlisted homes in Greece. Browse large photographs, zoom in, and share a home by its own URL.

## Add a home

Homes live in the app database. The four original residences are seeded on first start. A connected bot can add or update a home with `POST /api/properties` and `Authorization: Bearer` plus the ingest token. The lookbook is private, so the caller also needs Grok Bot sign-in or an API key that can open the app.

Open **Bot settings** from the footer or a bot badge to edit the shared villa search brief and copy the connection instructions. Bots can read the same requirements from the authenticated `GET /api/bot-settings` endpoint.

```text
Read GET /api/integration for the current API contract.
Read GET /api/bot-settings, GET /api/feedback and GET /api/properties before every search.
Apply the latest requirements and research any pending listing requests first.
Submit verified listing details and photos to POST /api/properties.
Check the returned property URL to verify success.
```

The feedback and property endpoints also return the current saved bot settings.

## Develop

```bash
npm install
npm run dev
```

The app runs at `http://127.0.0.1:4173`. Property pages live at `/property/<slug>`. Locally, ingest accepts the development fallback token when `INGEST_API_TOKEN` is unset.
