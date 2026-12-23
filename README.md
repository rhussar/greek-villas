# Greece House Scout

A quiet lookbook of shortlisted homes in Greece. Browse large photographs, zoom in, and share a home by its own URL.

## Add a home

Homes live in the app database. The four original residences are seeded on first start. A connected bot can add or update a home with `POST /api/properties` and `Authorization: Bearer` plus the ingest token. The lookbook is private, so the caller also needs Grok Bot sign-in or an API key that can open the app.

`GET /api/properties`, `GET /api/properties/:slug`, and `GET /api/feedback` return the current shortlist, including whether each home was saved or passed.

## Develop

```bash
npm install
npm run dev
```

The app runs at `http://127.0.0.1:4173`. Property pages live at `/property/<slug>`. Locally, ingest accepts the development fallback token when `INGEST_API_TOKEN` is unset.
