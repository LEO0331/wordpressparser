import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

test("HTTP preview, authorization, concurrent retries and complete rollback", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "wp-http-"));
  process.env.PROFILE_ROOT = root;
  process.env.ADMIN_API_KEY = "synthetic-http-key";
  process.env.VERCEL = "1";
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.OPENAI_API_KEY;
  const { default: app } = await import("../server.js");
  const { readFullProfile } = await import("../src/profile_store.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (route, body, key, auth = true) => fetch(base + route, { method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { "x-admin-key": "synthetic-http-key" } : {}),
      ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) });
  const items = [{ title: "Source", content: "Source evidence", date: null }];
  const options = { slug: "http-profile", name: "HTTP Profile", mode: "parser", language: "en" };
  const denied = await post("/api/profiles/save", { slug: options.slug, items }, null, false);
  assert.equal(denied.status, 403);
  const previewResponse = await post("/api/generate", { items, options }, null, false);
  assert.equal(previewResponse.status, 200);
  assert.match(previewResponse.headers.get("request-id"), /^req_/);
  const { preview, ...artifacts } = await previewResponse.json();
  const body = { slug: options.slug, name: options.name, items, options, preview, artifacts };
  assert.equal((await post("/api/profiles/save", { ...body, artifacts: { ...artifacts, skillMarkdown: "tampered" } }, "bad-preview-key")).status, 400);
  const saved = await post("/api/profiles/save", body, "good-preview-key");
  assert.equal(saved.status, 200);
  const prior = await readFullProfile(options.slug);
  assert.equal(prior.skillMarkdown, artifacts.skillMarkdown);
  const correction = { scope: "knowledge", correction: "Synthetic correction" };
  const route = "/api/profiles/http-profile/correct";
  const responses = await Promise.all([post(route, correction, "concurrent-key"), post(route, correction, "concurrent-key")]);
  assert.ok(responses.some(r => r.status === 200));
  assert.ok(responses.every(r => [200, 409].includes(r.status)));
  assert.equal((await post(route, correction, "concurrent-key")).status, 200);
  assert.equal((await post(route, { ...correction, correction: "different" }, "concurrent-key")).status, 409);
  const updated = await readFullProfile(options.slug);
  assert.equal(updated.meta.corrections_count, 1);
  const { listProfileVersions, rollbackProfileStore } = await import("../src/profile_store.js");
  const versions = await listProfileVersions(options.slug);
  assert.equal(versions.length, 1);
  await rollbackProfileStore(options.slug, versions[0]);
  const restored = await readFullProfile(options.slug);
  for (const key of ["meta", "skillMarkdown", "knowledgeMarkdown", "personaMarkdown", "normalizedItems", "rawSource", "knowledgeAnalysis", "personaAnalysis"]) assert.deepEqual(restored[key], prior[key], key);
});
