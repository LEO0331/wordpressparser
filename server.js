import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCorpus } from "./src/contracts.js";
import { observeRequest, requireAdminForMutation, sendSafeError, sendApiError, validateGeneration } from "./src/http.js";
import { withIdempotency, signPreview, validPreview } from "./src/idempotency.js";
export { logServerError, readAdminKey, requireAdminForMutation, sendSafeError } from "./src/http.js";
import { normalizeWordPressData } from "./src/parser.js";
import { analyzeCorpus, buildProfileArtifacts, generateArtifacts } from "./src/generator.js";
import { takeAiQuota } from "./src/ai_quota.js";
import { fetchByUrl } from "./src/url_extract.js";
import { convertWordPressXmlToObsidian, parseMultipartXmlUpload } from "./src/xml_bridge.js";
import {
  applyProfileCorrection,
  listProfiles,
  listProfileVersions,
  readFullProfile,
  readProfile,
  rollbackProfileStore,
  saveProfile,
  toSlug,
} from "./src/profile_store.js";

const app = express();
const port = Number(process.env.PORT || 3000);
const ADMIN_API_KEY = String(process.env.ADMIN_API_KEY || "").trim();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");

app.use(observeRequest);

app.use(express.json({ limit: "20mb" }));
app.use(express.static(publicDir));

async function allowPaidGeneration(options, res) {
  if (options.mode !== "ai" || !process.env.OPENAI_API_KEY) return true;
  let retryAfter;
  try {
    retryAfter = await takeAiQuota();
  } catch (error) {
    sendSafeError(res, {
      status: 503,
      message: "AI mode is temporarily unavailable. Try parser mode.",
      context: "ai-quota",
      error
    });
    return false;
  }
  if (!retryAfter) return true;
  res.setHeader("Retry-After", retryAfter);
  sendApiError(res, {
    status: 429,
    code: "ai_rate_limit",
    message: "AI request limit reached. Try again later or use parser mode."
  });
  return false;
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.OPENAI_API_KEY),
    blobConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    timestamp: new Date().toISOString()
  });
});

app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.post("/api/normalize", (req, res) => {
  try {
    const items = normalizeWordPressData(req.body?.data);
    res.json({
      items,
      metadata: { itemCount: items.length }
    });
  } catch (error) {
    sendSafeError(res, {
      status: 400,
      message: "Invalid source payload.",
      context: "normalize",
      error
    });
  }
});

export async function handleExtractUrlRequest(req, res, extract = fetchByUrl) {
  try {
    const url = req.body?.url;
    const platform = req.body?.platform ?? "auto";
    if (!url) {
      return sendApiError(res, {
        status: 400,
        code: "missing_required_param",
        message: "Missing url",
        param: "url"
      });
    }
    const items = await extract(url, platform);
    res.json({
      items,
      metadata: { itemCount: items.length }
    });
  } catch (error) {
    sendSafeError(res, {
      status: 400,
      message: "Failed to extract content from URL.",
      context: "extract-url",
      error
    });
  }
}

app.post("/api/extract-url", (req, res) => handleExtractUrlRequest(req, res));

export function handleConvertXmlRequest(req, res) {
  const knownClientCodes = new Set(["invalid_xml", "unsupported_format", "empty_export"]);
  try {
    const contentType = typeof req.get === "function"
      ? req.get("content-type")
      : req.headers?.["content-type"] ?? "";
    const xmlText = parseMultipartXmlUpload(req.body, contentType);
    const { zipBuffer, metadata } = convertWordPressXmlToObsidian(xmlText);
    const headerMetadata = {
      totalItems: metadata.totalItems,
      convertedItems: metadata.convertedItems,
      skippedItems: metadata.skippedItems,
      warningCount: metadata.warningCount,
      firstWarning: Array.isArray(metadata.warnings) && metadata.warnings.length
        ? String(metadata.warnings[0]).slice(0, 240)
        : ""
    };
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", "attachment; filename=\"obsidian-export.zip\"");
    res.setHeader("X-Conversion-Report", encodeURIComponent(JSON.stringify(headerMetadata)));
    return res.status(200).send(zipBuffer);
  } catch (error) {
    const code = String(error?.code || "");
    const status = knownClientCodes.has(code) ? 400 : 500;
    const message = status === 400
      ? error.message
      : "Failed to convert XML export.";
    return sendSafeError(res, {
      status,
      message,
      context: "convert-xml",
      error: status === 400 ? undefined : error
    });
  }
}

app.post(
  "/api/convert-xml",
  express.raw({ type: "multipart/form-data", limit: "25mb" }),
  handleConvertXmlRequest
);

app.post("/api/analyze", (req, res) => {
  try {
    const items = req.body?.items;
    const options = req.body?.options ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendApiError(res, {
        status: 400,
        code: "missing_required_param",
        message: "No items to analyze.",
        param: "items"
      });
    }
    if (!validateGeneration(res, items, options)) return;
    const result = analyzeCorpus(items, options);
    res.json(result);
  } catch (error) {
    sendSafeError(res, {
      status: 500,
      message: "Failed to analyze corpus.",
      context: "analyze",
      error
    });
  }
});

app.post("/api/build", async (req, res) => {
  try {
    const slug = toSlug(req.body?.slug || "author-profile");
    const name = req.body?.name || "Author";
    const items = req.body?.items;
    const options = req.body?.options ?? {};

    if (!Array.isArray(items) || items.length === 0) {
      return sendApiError(res, {
        status: 400,
        code: "missing_required_param",
        message: "No items to build from.",
        param: "items"
      });
    }

    if (!validateGeneration(res, items, options)) return;

    if (!(await allowPaidGeneration(options, res))) return;
    const artifacts = await buildProfileArtifacts({
      slug,
      name,
      items,
      options
    });
    res.json(artifacts);
  } catch (error) {
    sendSafeError(res, {
      status: 500,
      message: "Failed to build profile artifacts.",
      context: "build",
      error
    });
  }
});

app.post(
  "/api/profiles/save",
  requireAdminForMutation,
  withIdempotency({ route: "profiles-save", getSlug: (req) => req.body?.slug }, async (req, res) => {
    try {
      const slug = toSlug(req.body?.slug);
      const name = req.body?.name || "Author";
      const items = req.body?.items;
      const options = req.body?.options ?? {};
      const rawSource = req.body?.rawSource;

      if (!Array.isArray(items) || items.length === 0) {
        return sendApiError(res, {
          status: 400,
          code: "missing_required_param",
          message: "No items to save.",
          param: "items"
        });
      }

      if (!validateGeneration(res, items, options)) return;
      let artifacts;
      if (req.body?.preview || req.body?.artifacts) {
        artifacts = req.body.artifacts;
        if (!artifacts || artifacts.meta?.slug !== slug || artifacts.meta?.name !== name ||
            !validPreview(req.body.preview, artifacts, items)) return sendApiError(res, {
          status: 400, code: "invalid_preview", message: "Preview changed or expired. Generate again before saving."
        });
      } else {
        if (!(await allowPaidGeneration(options, res))) return;
        artifacts = await buildProfileArtifacts({ slug, name, items, options });
      }

      const saveResult = await saveProfile({
        slug,
        meta: artifacts.meta,
        knowledgeMarkdown: artifacts.knowledgeMarkdown,
        personaMarkdown: artifacts.personaMarkdown,
        skillMarkdown: artifacts.skillMarkdown,
        wikiMarkdown: artifacts.wikiMarkdown,
        knowledgeAnalysis: artifacts.knowledgeAnalysis,
        personaAnalysis: artifacts.personaAnalysis,
        rawSource,
        normalizedItems: items
      }, { createOnly: true });

      res.json({
        ...artifacts,
        storage: saveResult
      });
    } catch (error) {
      if (error.code === "profile_already_exists") {
        return sendApiError(res, {
          status: 409,
          type: "conflict_error",
          code: error.code,
          message: "This profile slug is already in use. Choose another slug.",
          param: "slug"
        });
      }
      sendSafeError(res, {
        status: 500,
        message: "Failed to save profile.",
        context: "profiles-save",
        error
      });
    }
  })
);

app.get("/api/profiles", requireAdminForMutation, async (req, res) => {
  try {
    const profiles = await listProfiles();
    const limitInput = Number(req.query?.limit ?? 100);
    const limit = Number.isFinite(limitInput)
      ? Math.min(Math.max(Math.trunc(limitInput), 1), 100)
      : 100;
    const startingAfter = String(req.query?.starting_after || "").trim();
    const startIndex = startingAfter
      ? profiles.findIndex((profile) => profile.slug === startingAfter) + 1
      : 0;
    const safeStartIndex = startIndex > 0 ? startIndex : 0;
    const page = profiles.slice(safeStartIndex, safeStartIndex + limit);
    res.json({
      object: "list",
      data: page,
      profiles: page,
      has_more: safeStartIndex + limit < profiles.length,
      url: "/api/profiles"
    });
  } catch (error) {
    sendSafeError(res, {
      status: 500,
      message: "Failed to list profiles.",
      context: "profiles-list",
      error
    });
  }
});

app.get("/api/profiles/:slug", requireAdminForMutation, async (req, res) => {
  try {
    const profile = await readProfile(req.params.slug);
    const versions = await listProfileVersions(profile.slug);
    res.json({
      ...profile,
      versions
    });
  } catch (error) {
    sendSafeError(res, {
      status: 404,
      message: "Profile not found.",
      context: "profiles-read",
      error
    });
  }
});

app.post(
  "/api/profiles/:slug/update",
  requireAdminForMutation,
  withIdempotency({ route: "profiles-update", getSlug: (req) => req.params.slug }, async (req, res) => {
    try {
      const slug = toSlug(req.params.slug);
      const incomingItems = req.body?.items;
      if (incomingItems !== undefined && !isCorpus(incomingItems)) return sendApiError(res, { status: 400, code: "invalid_generation_input", message: "Invalid corpus items.", param: "items" });
      const options = req.body?.options ?? {};

      let prior;
      try { prior = await readFullProfile(slug); }
      catch (error) {
        if (error.message === "Profile not found" && !incomingItems?.length) return sendApiError(res, {
          status: 400, code: "missing_required_param", message: "No profile data to update.", param: "items"
        });
        throw error;
      }
      const merged = [...prior.normalizedItems, ...(Array.isArray(incomingItems) ? incomingItems : [])];
      if (!merged.length) {
        return sendApiError(res, {
          status: 400,
          code: "missing_required_param",
          message: "No profile data to update.",
          param: "items"
        });
      }

      if (!validateGeneration(res, merged, options)) return;

      if (!(await allowPaidGeneration(options, res))) return;
      const artifacts = await buildProfileArtifacts({
        slug,
        name: prior.meta.name || slug,
        items: merged,
        options
      });

      const saved = await saveProfile({
        slug,
        meta: {
          ...artifacts.meta,
          created_at: prior.meta.created_at,
          updated_at: new Date().toISOString()
        },
        knowledgeMarkdown: artifacts.knowledgeMarkdown,
        personaMarkdown: artifacts.personaMarkdown,
        skillMarkdown: artifacts.skillMarkdown,
        wikiMarkdown: artifacts.wikiMarkdown,
        knowledgeAnalysis: artifacts.knowledgeAnalysis,
        personaAnalysis: artifacts.personaAnalysis,
        normalizedItems: merged
      }, { expectedRevision: prior.revisionId });

      res.json({ ...artifacts, storage: saved });
    } catch (error) {
      if (error.code === "profile_revision_conflict") return sendApiError(res, { status: 409, code: error.code, message: error.message });
      sendSafeError(res, {
        status: 500,
        message: "Failed to update profile.",
        context: "profiles-update",
        error
      });
    }
  })
);

app.post(
  "/api/profiles/:slug/correct",
  requireAdminForMutation,
  withIdempotency({ route: "profiles-correct", getSlug: (req) => req.params.slug }, async (req, res) => {
    try {
      const slug = toSlug(req.params.slug);
      const correction = String(req.body?.correction || "").trim();
      const scope = String(req.body?.scope || "persona");
      if (!["knowledge", "persona"].includes(scope)) return sendApiError(res, { status: 400, code: "invalid_correction_scope", message: "Invalid correction scope.", param: "scope" });
      if (!correction) {
        return sendApiError(res, {
          status: 400,
          code: "missing_required_param",
          message: "Missing correction text.",
          param: "correction"
        });
      }
      const result = await applyProfileCorrection(slug, scope, correction);
      res.json(result);
    } catch (error) {
      if (error.code === "profile_revision_conflict") return sendApiError(res, { status: 409, code: error.code, message: error.message });
      sendSafeError(res, {
        status: 500,
        message: "Failed to apply correction.",
        context: "profiles-correct",
        error
      });
    }
  })
);

app.post(
  "/api/profiles/:slug/rollback",
  requireAdminForMutation,
  withIdempotency({ route: "profiles-rollback", getSlug: (req) => req.params.slug }, async (req, res) => {
    try {
      const slug = toSlug(req.params.slug);
      const version = req.body?.version;
      if (!version) {
        return sendApiError(res, {
          status: 400,
          code: "missing_required_param",
          message: "Missing version.",
          param: "version"
        });
      }
      const result = await rollbackProfileStore(slug, version);
      res.json(result);
    } catch (error) {
      if (error.code === "profile_revision_conflict") return sendApiError(res, { status: 409, code: error.code, message: error.message });
      sendSafeError(res, {
        status: 500,
        message: "Failed to rollback profile.",
        context: "profiles-rollback",
        error
      });
    }
  })
);

app.post("/api/generate", async (req, res) => {
  try {
    const items = req.body?.items;
    const options = req.body?.options ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendApiError(res, {
        status: 400,
        code: "missing_required_param",
        message: "No items to generate from.",
        param: "items"
      });
    }
    if (!validateGeneration(res, items, options)) return;
    if (!(await allowPaidGeneration(options, res))) return;
    const artifacts = await generateArtifacts(items, { ...options, slug: toSlug(options.slug || "author-profile") });
    const preview = ADMIN_API_KEY ? signPreview({ artifacts, items }) : null;
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...artifacts, preview });
  } catch (error) {
    sendSafeError(res, {
      status: 500,
      message: "Failed to generate artifacts.",
      context: "generate",
      error
    });
  }
});

if (!process.env.VERCEL) {
  app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`wordpress-parser running at http://localhost:${port}`);
  });
}

export default app;
