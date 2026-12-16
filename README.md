# WordPress Author Skill Pipeline

Node-first pipeline that turns WordPress sources into a reusable `skill.md`.

## What it does

- Ingests WordPress JSON, URL, or pasted JSON in the UI
- Supports WordPress XML export (WXR) migration to Obsidian-ready Markdown ZIP
- Supports URL extraction from WordPress and PIXNET (public articles)
- Normalizes posts/pages into a corpus
- Analyzes two tracks:
  - Knowledge
  - Persona (writing tone/style)
- Builds artifacts:
  - `skill.md` (primary)
  - `knowledge.md`
  - `persona.md`
  - `wiki.md`
  - `meta.json`
- Stores profiles under `profiles/{slug}/` with version snapshots

## Language support

- English (`en`)
- Traditional Chinese (`zh-TW`)

## Generation modes

- `ai` mode: uses `OPENAI_API_KEY` and model generation
- `parser` mode: deterministic fallback when no API key is present

If `OPENAI_API_KEY` is missing, the system automatically falls back to parser mode.

## Quick start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Environment

- `OPENAI_API_KEY` (optional)
- `OPENAI_MODEL` (optional, default `gpt-4.1-mini`)
- `PORT` (optional, default `3000`)
- `BLOB_READ_WRITE_TOKEN` (optional, required for persistent storage on Vercel)
- `WP_BASE_URL`, `WP_USERNAME`, `WP_APP_PASSWORD` (optional, for MCP sidecar)
- `WP_API_VERSION` (optional, default `v2`, for MCP sidecar)
- `ADMIN_API_KEY` (required to list, read, update, correct, or roll back stored profiles)

Storage behavior:
- If `BLOB_READ_WRITE_TOKEN` is present, profile data is saved to a **private** Vercel Blob store.
- Otherwise, profile data is saved to local filesystem under `profiles/{slug}/`.

When upgrading from a public Blob store, pause profile writes, create a private store, and copy the existing `profiles/` objects to the new store under the same pathnames. Point `BLOB_READ_WRITE_TOKEN` at the private store, set `ADMIN_API_KEY`, and verify authenticated profile reads and updates. Remove the old public `profiles/` and `idempotency/` objects after verifying the migration. Public blob URLs can remain cached after deletion. See [Vercel Blob storage and caching](https://vercel.com/docs/vercel-blob).

## Vercel deployment

This repo includes [vercel.json](./vercel.json) tuned for Express.

Recommended project settings:
- Framework Preset: Other
- Root Directory: repository root
- Production Branch: `main`
- Environment Variables:
  - `OPENAI_API_KEY` (optional)
  - `OPENAI_MODEL` (optional)
  - `BLOB_READ_WRITE_TOKEN` (private store token required for persistent profiles and AI generation on Vercel)
  - `ADMIN_API_KEY` (required for profile reads and administrative changes)

Paid AI requests share a limit of 12 per minute and 200 per UTC day. Vercel stores the counter in the private Blob store so it is shared across instances. Standalone Node without Blob uses an in-memory counter per process. Requests above the limit receive `429` with `Retry-After`. Parser mode remains available without an AI allowance.

## API

All JSON responses include a `Request-Id` response header and `API-Version: 2026-06-11`.

Error responses keep the legacy top-level `error` string and also include a structured envelope:

```json
{
  "error": "Missing url",
  "request_id": "req_...",
  "error_details": {
    "type": "invalid_request_error",
    "code": "missing_required_param",
    "message": "Missing url",
    "param": "url",
    "request_id": "req_..."
  }
}
```

- `POST /api/normalize`
  - body: `{ "data": <wordpress_json> }`
- `POST /api/extract-url`
  - body: `{ "url": "https://example.wordpress.com/", "platform": "auto|wordpress|pixnet" }`
- `POST /api/analyze`
  - body: `{ "items": [...], "options": { "language": "en|zh-TW|auto", "mode": "parser|ai" } }`
- `POST /api/convert-xml`
  - upload: `multipart/form-data` with `file=<wordpress-export.xml>`
  - success: `application/zip` (`obsidian-export.zip`) and `X-Conversion-Report` metadata header
  - error: `{ "error": "<invalid_xml|unsupported_format|empty_export message>" }`
- `POST /api/build`
  - body: `{ "slug": "x", "name": "X", "items": [...], "options": { ... } }`
- `POST /api/profiles/save`
  - body: same as build, creates a new profile under `profiles/{slug}/`
  - returns `409` when the slug is already in use
- `GET /api/profiles`
  - query: `limit=1..100`, `starting_after=<profile_slug>`
  - response: `{ "object": "list", "data": [...], "profiles": [...], "has_more": false, "url": "/api/profiles" }`
- `GET /api/profiles/:slug`
- `POST /api/profiles/:slug/update`
  - body: `{ "items": [...], "options": { ... } }`
- `POST /api/profiles/:slug/correct`
  - body: `{ "scope": "knowledge|persona", "correction": "..." }`
- `POST /api/profiles/:slug/rollback`
  - body: `{ "version": "vN-....json" }`

Admin-only endpoints:
- `POST /api/profiles/save` (owner API key is required for persistent creation; public preview and downloads remain available)
- `GET /api/profiles`
- `GET /api/profiles/:slug`
- `/api/profiles/:slug/update`
- `/api/profiles/:slug/correct`
- `/api/profiles/:slug/rollback`

Set `ADMIN_API_KEY` and send either `x-admin-key: <key>` or `Authorization: Bearer <key>`.

Mutation idempotency:
- Supported on `/api/profiles/save`, `/api/profiles/:slug/update`, `/api/profiles/:slug/correct`, and `/api/profiles/:slug/rollback`.
- Send `Idempotency-Key: <client-generated-key>` for safe retries.
- Same key + same route/slug/body returns the cached response.
- Same key + different body returns `409`.
- Keys are atomically reserved before mutation. Pending or uncertain requests fail closed with 409 and require operator reconciliation; completed keys replay the recorded outcome. Do not delete uncertain records or automatically retry with a different key. Legacy snapshots lacking corpus and analyses cannot be restored as complete revisions. New revisions are immutable on Blob and atomically replaced on local storage.

## Node utilities

- `node node_tools/version_manager.js backup <slug>`
- `node node_tools/version_manager.js list <slug>`
- `node node_tools/version_manager.js rollback <slug> <version>`
- `node node_tools/skill_writer.js <slug>`

## WordPress MCP sidecar

You can run an independent MCP server without affecting existing API/deployment:

```bash
npm run mcp:wp
```

See setup and tool docs in `docs/mcp-wordpress.md`.

## Reference design assets

`create-author-skill/` contains skill and prompt templates aligned with this pipeline design.

## CI/CD

GitHub Actions pipeline is included at [ci.yml](./.github/workflows/ci.yml):
- install dependencies
- run static check
- boot server
- run API smoke test (`npm run test:smoke`)

Lighthouse CI pipeline is included at [lighthouse.yml](./.github/workflows/lighthouse.yml):
- runs on PR/push/manual dispatch
- audits `http://127.0.0.1:3000/` using [lighthouserc.json](./lighthouserc.json)
- uploads artifacts and publishes temporary public dashboard links in the workflow summary

### Reviewed preview and revision migration
Generate returns a short-lived signed preview when the owner key is configured. The UI submits that exact artifact and its corpus with a stable idempotency key. Direct authenticated API creation remains supported. Local updated profiles use a canonical atomic revision.json; the CLI now delegates to the same storage implementation, including Blob. Old loose files are retained for migration, not authoritative after revision publication. Keep uncertain pending keys, orphan staged revisions and stale local locks until an operator has reconciled their outcome. Never remove a live writer's lock.

## Engineering readiness

See [engineering readiness](docs/engineering-readiness.md) and [agent instructions](AGENTS.md). The PR quality job includes boundary typing, architecture, regression, targeted mutation, audit, browser and bounded formal checks. Formatting is advisory during migration. Repository rulesets must be configured separately by the owner.
