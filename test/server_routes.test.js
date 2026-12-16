import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

process.env.VERCEL = "1";
process.env.ADMIN_API_KEY = "secret-key";
const { default: app, handleConvertXmlRequest, handleExtractUrlRequest } = await import("../server.js");
const { readNormalizedItems } = await import("../src/profile_store.js");

function getRouteHandlers(appInstance, method, path) {
  const layer = appInstance._router?.stack?.find(
    (x) => x?.route?.path === path && x?.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
  const handlers = layer.route.stack?.map((x) => x?.handle).filter(Boolean) ?? [];
  if (!handlers.length) throw new Error(`Handler not found for route ${path}`);
  return handlers;
}

async function invokeRoute(appInstance, method, path, req, res) {
  // Existing save scenarios exercise an authorized owner; explicit denial tests opt out.
  if (path === "/api/profiles/save" && !req.unauthenticated) {
    const originalGet = req.get;
    req.get = (name) => name.toLowerCase() === "x-admin-key" ? "secret-key" : originalGet?.(name) || "";
  }
  const handlers = getRouteHandlers(appInstance, method, path);
  let idx = 0;
  async function next() {
    const fn = handlers[idx++];
    if (!fn) return;
    await fn(req, res, next);
  }
  await next();
}

function createRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    locals: {},
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

function reqGet(headers = {}) {
  const normalized = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );
  return (name) => normalized.get(String(name).toLowerCase()) || "";
}

const adminHeaders = reqGet({ "x-admin-key": "secret-key" });
const testSlug = "route-profile";
const testProfileDir = path.resolve(process.cwd(), "profiles", testSlug);

test("/api/normalize returns normalized items", async () => {
  const req = {
    body: {
      data: {
        posts: [
          {
            title: "Route Test",
            content: "<p>Hello route normalize</p>",
            date: "2026-04-14",
            URL: "https://example.com/route-test"
          }
        ]
      }
    }
  };
  const res = createRes();

  await invokeRoute(app, "post", "/api/normalize", req, res);
  assert.equal(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.items));
  assert.equal(res.body.items.length, 1);
  assert.equal(res.body.items[0].title, "Route Test");
});

test("/api/extract-url with missing url returns 400", async () => {
  const req = { body: { platform: "auto" } };
  const res = createRes();

  await invokeRoute(app, "post", "/api/extract-url", req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "Missing url");
  assert.equal(res.body.error_details.code, "missing_required_param");
  assert.equal(res.body.error_details.param, "url");
  assert.match(res.body.request_id, /^req_/);
});

test("/api/extract-url supports pixnet platform parameter", async () => {
  const url = "https://alice.pixnet.net/blog";
  const res = createRes();
  await handleExtractUrlRequest({ body: { url, platform: "pixnet" } }, res, async (input, platform) => {
    assert.equal(input, url);
    assert.equal(platform, "pixnet");
    return [{ title: "PIXNET Route" }];
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.metadata.itemCount, 1);
  assert.equal(res.body.items[0].title, "PIXNET Route");
});

test("/api/extract-url returns generic error text for invalid url", async () => {
  const req = {
    body: {
      url: "not-a-url",
      platform: "wordpress"
    }
  };
  const res = createRes();

  await invokeRoute(app, "post", "/api/extract-url", req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "Failed to extract content from URL.");
});

test("/api/convert-xml returns zip and conversion report metadata", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <item>
      <title>Route XML</title>
      <link>https://example.com/route-xml</link>
      <content:encoded><![CDATA[<p>hello <a href="https://example.com">world</a></p>]]></content:encoded>
      <wp:post_id>900</wp:post_id>
      <wp:post_date>2026-04-14 10:00:00</wp:post_date>
      <wp:post_name>route-xml</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
    </item>
  </channel>
</rss>`;
  const boundary = "----WebKitFormBoundaryRoute";
  const body = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="export.xml"\r\n` +
    "Content-Type: text/xml\r\n\r\n" +
    xml +
    `\r\n--${boundary}--\r\n`
  );
  const req = {
    body,
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`
    }
  };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };

  handleConvertXmlRequest(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "application/zip");
  assert.ok(Buffer.isBuffer(res.body));
  assert.equal(res.body.subarray(0, 2).toString("utf8"), "PK");
  const report = JSON.parse(decodeURIComponent(res.headers["x-conversion-report"]));
  assert.equal(report.convertedItems, 1);
  assert.equal(report.warningCount, 0);
  assert.equal(report.firstWarning, "");
  assert.equal("warnings" in report, false);
});

test("/api/convert-xml returns 400 with invalid_xml errors", async () => {
  const boundary = "----WebKitFormBoundaryRoute";
  const body = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="broken.xml"\r\n` +
    "Content-Type: text/xml\r\n\r\n" +
    "not xml" +
    `\r\n--${boundary}--\r\n`
  );
  const req = {
    body,
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`
    }
  };
  const res = createRes();
  handleConvertXmlRequest(req, res);
  assert.equal(res.statusCode, 400);
  assert.ok(String(res.body.error).includes("valid WordPress WXR XML export"));
});

test("admin-only profile mutations reject unauthenticated callers", async () => {
  const req = {
    params: { slug: "unit-profile-store" },
    body: { version: "v-2026-04-14.json" },
    get() {
      return "";
    }
  };
  const res = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/rollback", req, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, "Forbidden.");
});

test("/api/health returns service status", async () => {
  const req = {};
  const res = createRes();
  await invokeRoute(app, "get", "/api/health", req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.ok(res.body.timestamp);
});

test("GET / returns index file", async () => {
  const req = {};
  const res = {
    sentFile: "",
    sendFile(file) {
      this.sentFile = file;
    }
  };
  await invokeRoute(app, "get", "/", req, res);
  assert.ok(String(res.sentFile).endsWith(path.join("public", "index.html")));
});

test("/api/analyze validates empty items and analyzes valid payload", async () => {
  const emptyReq = { body: { items: [] } };
  const emptyRes = createRes();
  await invokeRoute(app, "post", "/api/analyze", emptyReq, emptyRes);
  assert.equal(emptyRes.statusCode, 400);

  const req = {
    body: {
      items: [
        {
          title: "A",
          content: "alpha beta gamma",
          date: "2026-04-14",
          url: "https://example.com/a",
          categories: [],
          tags: []
        }
      ],
      options: { language: "en" }
    }
  };
  const res = createRes();
  await invokeRoute(app, "post", "/api/analyze", req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.metadata.itemCount, 1);
});

test("/api/generate validates and returns markdown artifacts", async () => {
  const badReq = { body: { items: [] } };
  const badRes = createRes();
  await invokeRoute(app, "post", "/api/generate", badReq, badRes);
  assert.equal(badRes.statusCode, 400);

  const req = {
    body: {
      items: [
        {
          title: "A",
          content: "alpha beta gamma",
          date: "2026-04-14",
          url: "https://example.com/a",
          categories: [],
          tags: []
        }
      ],
      options: { language: "en", mode: "parser" }
    }
  };
  const res = createRes();
  await invokeRoute(app, "post", "/api/generate", req, res);
  assert.equal(res.statusCode, 200);
  assert.ok(String(res.body.skillMarkdown || "").includes("## PART A"));
});

test("/api/build and /api/generate reject malformed payload with 400", async () => {
  const malformed = {
    items: [
      {
        title: "bad",
        content: null,
        date: "2026-04-14",
        url: "https://example.com/bad",
        categories: [],
        tags: []
      }
    ],
    options: { language: "en" }
  };

  const buildRes = createRes();
  await invokeRoute(app, "post", "/api/build", { body: malformed }, buildRes);
  assert.equal(buildRes.statusCode, 400);
  assert.equal(buildRes.body.error_details.code, "invalid_generation_input");

  const genRes = createRes();
  await invokeRoute(app, "post", "/api/generate", { body: malformed }, genRes);
  assert.equal(genRes.statusCode, 400);
  assert.equal(genRes.body.error_details.code, "invalid_generation_input");
});

test("/api/profiles/save -> list -> read flow works", async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  await fs.rm(testProfileDir, { recursive: true, force: true });

  const saveReq = {
    body: {
      slug: testSlug,
      name: "Route User",
      items: [
        {
          title: "A",
          content: "alpha beta gamma",
          date: "2026-04-14",
          url: "https://example.com/a",
          categories: [],
          tags: []
        }
      ],
      options: { language: "en", mode: "parser" },
      rawSource: { type: "route-test" }
    }
  };
  const saveRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/save", saveReq, saveRes);
  assert.equal(saveRes.statusCode, 200);
  assert.equal(saveRes.body.storage.slug, testSlug);

  const duplicateRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/save", {
    body: { ...saveReq.body, name: "Another User" }
  }, duplicateRes);
  assert.equal(duplicateRes.statusCode, 409);
  assert.equal(duplicateRes.body.error_details.code, "profile_already_exists");

  const listRes = createRes();
  await invokeRoute(app, "get", "/api/profiles", { get: adminHeaders }, listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.object, "list");
  assert.deepEqual(listRes.body.data, listRes.body.profiles);
  assert.equal(typeof listRes.body.has_more, "boolean");
  assert.equal(listRes.body.url, "/api/profiles");
  assert.ok(Array.isArray(listRes.body.profiles));
  assert.ok(listRes.body.profiles.some((x) => x.slug === testSlug));

  const pagedListRes = createRes();
  await invokeRoute(app, "get", "/api/profiles", { get: adminHeaders, query: { limit: "1" } }, pagedListRes);
  assert.equal(pagedListRes.statusCode, 200);
  assert.ok(pagedListRes.body.profiles.length <= 1);
  assert.deepEqual(pagedListRes.body.data, pagedListRes.body.profiles);

  const readReq = { get: adminHeaders, params: { slug: testSlug } };
  const readRes = createRes();
  await invokeRoute(app, "get", "/api/profiles/:slug", readReq, readRes);
  assert.equal(readRes.statusCode, 200);
  assert.equal(readRes.body.slug, testSlug);
  assert.equal(readRes.body.meta.name, "Route User");
  assert.equal(readRes.headers["cache-control"], "no-store");
  assert.ok(Array.isArray(readRes.body.versions));

  await fs.rm(testProfileDir, { recursive: true, force: true });
});

test("profile list and detail require the admin key", async () => {
  for (const route of ["/api/profiles", "/api/profiles/:slug"]) {
    const res = createRes();
    await invokeRoute(app, "get", route, { get: reqGet(), params: { slug: testSlug } }, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers["cache-control"], "no-store");
  }
});

test("idempotent save rejects JSON beyond the supported nesting limit", async () => {
  let rawSource = {};
  for (let depth = 0; depth < 65; depth += 1) rawSource = { nested: rawSource };
  const res = createRes();
  await invokeRoute(app, "post", "/api/profiles/save", {
    body: { slug: testSlug, rawSource },
    get: reqGet({ "Idempotency-Key": "depth-limit-check" })
  }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error_details.code, "request_too_deep");
});

test("/api/profiles/:slug returns 404 for missing profile", async () => {
  const req = { get: adminHeaders, params: { slug: "missing-profile-slug" } };
  const res = createRes();
  await invokeRoute(app, "get", "/api/profiles/:slug", req, res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error, "Profile not found.");
});

test("/api/profiles/save validates missing items", async () => {
  const res = createRes();
  await invokeRoute(app, "post", "/api/profiles/save", { body: { items: [] } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "No items to save.");
});

test("profile save idempotency returns cached response and rejects key body mismatch", async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  await fs.rm(testProfileDir, { recursive: true, force: true });
  await fs.rm(path.resolve(process.cwd(), "profiles", ".idempotency"), { recursive: true, force: true });

  const body = {
    slug: testSlug,
    name: "Route User",
    items: [
      {
        title: "A",
        content: "alpha beta gamma",
        date: "2026-04-14",
        url: "https://example.com/a",
        categories: [],
        tags: []
      }
    ],
    options: { language: "en", mode: "parser" }
  };
  const firstRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    { body, get: reqGet({ "idempotency-key": "save-key-0001" }) },
    firstRes
  );
  assert.equal(firstRes.statusCode, 200);

  const secondRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    { body, get: reqGet({ "idempotency-key": "save-key-0001" }) },
    secondRes
  );
  assert.equal(secondRes.statusCode, 200);
  assert.deepEqual(secondRes.body.storage, firstRes.body.storage);

  const versionsRes = createRes();
  await invokeRoute(app, "get", "/api/profiles/:slug", { get: adminHeaders, params: { slug: testSlug } }, versionsRes);
  assert.equal(versionsRes.statusCode, 200);
  assert.equal(versionsRes.body.versions.length, 0);

  const conflictRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    {
      body: { ...body, name: "Different User" },
      get: reqGet({ "idempotency-key": "save-key-0001" })
    },
    conflictRes
  );
  assert.equal(conflictRes.statusCode, 409);
  assert.equal(conflictRes.body.error, "Idempotency key reused with a different request.");
  assert.equal(conflictRes.body.error_details.type, "idempotency_error");
  assert.equal(conflictRes.body.error_details.code, "idempotency_key_reused_with_different_params");

  await fs.rm(testProfileDir, { recursive: true, force: true });
});

test("profile correction idempotency prevents duplicate correction logs", async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  await fs.rm(testProfileDir, { recursive: true, force: true });
  await fs.rm(path.resolve(process.cwd(), "profiles", ".idempotency"), { recursive: true, force: true });

  const saveRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    {
      body: {
        slug: testSlug,
        name: "Route User",
        items: [
          {
            title: "Seed",
            content: "seed content",
            date: "2026-04-14",
            url: "https://example.com/seed",
            categories: [],
            tags: []
          }
        ],
        options: { language: "en", mode: "parser" }
      }
    },
    saveRes
  );
  assert.equal(saveRes.statusCode, 200);

  const correctionReq = {
    params: { slug: testSlug },
    body: { scope: "persona", correction: "be concise" },
    get: reqGet({
      "x-admin-key": "secret-key",
      "idempotency-key": "correct-key-0001"
    })
  };
  const firstRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/correct", correctionReq, firstRes);
  assert.equal(firstRes.statusCode, 200);

  const secondRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/correct", correctionReq, secondRes);
  assert.equal(secondRes.statusCode, 200);
  assert.deepEqual(secondRes.body, firstRes.body);

  const readRes = createRes();
  await invokeRoute(app, "get", "/api/profiles/:slug", { get: adminHeaders, params: { slug: testSlug } }, readRes);
  assert.equal(readRes.statusCode, 200);
  assert.equal(readRes.body.meta.corrections_count, 1);
  assert.equal(readRes.body.personaMarkdown.match(/be concise/g)?.length, 1);
  assert.equal(readRes.body.versions.length, 1);

  await fs.rm(testProfileDir, { recursive: true, force: true });
});

test("profile update idempotency prevents duplicate merged items", async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  await fs.rm(testProfileDir, { recursive: true, force: true });
  await fs.rm(path.resolve(process.cwd(), "profiles", ".idempotency"), { recursive: true, force: true });

  const saveRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    {
      body: {
        slug: testSlug,
        name: "Route User",
        items: [
          {
            title: "Seed",
            content: "seed content",
            date: "2026-04-14",
            url: "https://example.com/seed",
            categories: [],
            tags: []
          }
        ],
        options: { language: "en", mode: "parser" }
      }
    },
    saveRes
  );
  assert.equal(saveRes.statusCode, 200);

  const updateReq = {
    params: { slug: testSlug },
    body: {
      items: [
        {
          title: "Update",
          content: "update content",
          date: "2026-04-15",
          url: "https://example.com/update",
          categories: [],
          tags: []
        }
      ],
      options: { language: "en", mode: "parser" }
    },
    get: reqGet({
      "x-admin-key": "secret-key",
      "idempotency-key": "update-key-0001"
    })
  };
  const firstRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/update", updateReq, firstRes);
  assert.equal(firstRes.statusCode, 200);

  const secondRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/update", updateReq, secondRes);
  assert.equal(secondRes.statusCode, 200);
  assert.deepEqual(secondRes.body.storage, firstRes.body.storage);

  const normalizedItems = await readNormalizedItems(testSlug);
  assert.deepEqual(normalizedItems.map((item) => item.title), ["Seed", "Update"]);

  await fs.rm(testProfileDir, { recursive: true, force: true });
});

test("admin update returns 400 when merged data is empty", async () => {
  const res = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/update",
    {
      params: { slug: "non-existent" },
      body: { items: [] },
      get(name) {
        if (name === "x-admin-key") return "secret-key";
        return "";
      }
    },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "No profile data to update.");
});

test("admin update/correct/rollback surface safe 500 messages on missing profile/invalid version", async () => {
  const authReqBase = {
    get(name) {
      if (name === "x-admin-key") return "secret-key";
      return "";
    }
  };

  const updateRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/update",
    {
      ...authReqBase,
      params: { slug: "missing-slug" },
      body: {
        items: [{ title: "x", content: "y", date: "2026-01-01", url: "u", categories: [], tags: [] }]
      }
    },
    updateRes
  );
  assert.equal(updateRes.statusCode, 500);
  assert.equal(updateRes.body.error, "Failed to update profile.");

  const correctRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/correct",
    {
      ...authReqBase,
      params: { slug: "missing-slug" },
      body: { scope: "persona", correction: "fix this" }
    },
    correctRes
  );
  assert.equal(correctRes.statusCode, 500);
  assert.equal(correctRes.body.error, "Failed to apply correction.");

  const rollbackRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/rollback",
    {
      ...authReqBase,
      params: { slug: "missing-slug" },
      body: { version: "bad/../v.json" }
    },
    rollbackRes
  );
  assert.equal(rollbackRes.statusCode, 500);
  assert.equal(rollbackRes.body.error, "Failed to rollback profile.");
});

test("admin protected update/correct/rollback works with key", async () => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  await fs.rm(testProfileDir, { recursive: true, force: true });

  const seedItems = [
    {
      title: "Seed",
      content: "seed content",
      date: "2026-04-14",
      url: "https://example.com/seed",
      categories: [],
      tags: []
    }
  ];
  const saveRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/save",
    {
      body: {
        slug: testSlug,
        name: "Route User",
        items: seedItems,
        options: { language: "en", mode: "parser" }
      }
    },
    saveRes
  );
  assert.equal(saveRes.statusCode, 200);

  const adminHeadersReq = {
    params: { slug: testSlug },
    body: {
      items: [
        {
          title: "Update",
          content: "update content",
          date: "2026-04-15",
          url: "https://example.com/update",
          categories: [],
          tags: []
        }
      ],
      options: { language: "en", mode: "parser" }
    },
    get(name) {
      if (name === "x-admin-key") return "secret-key";
      return "";
    }
  };
  const updateRes = createRes();
  await invokeRoute(app, "post", "/api/profiles/:slug/update", adminHeadersReq, updateRes);
  assert.equal(updateRes.statusCode, 200);

  const correctRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/correct",
    {
      params: { slug: testSlug },
      body: { scope: "persona", correction: "be concise" },
      get(name) {
        if (name === "authorization") return "Bearer secret-key";
        return "";
      }
    },
    correctRes
  );
  assert.equal(correctRes.statusCode, 200);

  const readRes = createRes();
  await invokeRoute(app, "get", "/api/profiles/:slug", { get: adminHeaders, params: { slug: testSlug } }, readRes);
  const version = readRes.body.versions[0];
  assert.ok(version);

  const rollbackRes = createRes();
  await invokeRoute(
    app,
    "post",
    "/api/profiles/:slug/rollback",
    {
      params: { slug: testSlug },
      body: { version },
      get(name) {
        if (name === "x-admin-key") return "secret-key";
        return "";
      }
    },
    rollbackRes
  );
  assert.equal(rollbackRes.statusCode, 200);
  assert.equal(rollbackRes.body.restored, true);

  await fs.rm(testProfileDir, { recursive: true, force: true });
});


test("persistent profile creation requires owner authorization", async () => {
  const res = createRes();
  await invokeRoute(app, "post", "/api/profiles/save", { unauthenticated: true, get: reqGet(), body: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.headers["cache-control"], "no-store");
});
