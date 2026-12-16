import crypto from "node:crypto";
import { logServerError, sendSafeError, sendApiError } from "./http.js";
import { toSlug, readIdempotencyRecord, reserveIdempotencyRecord, writeIdempotencyRecord } from "./profile_store.js";
const ADMIN_API_KEY = String(process.env.ADMIN_API_KEY || "").trim();
const MAX_REQUEST_DEPTH = 64;

function stableStringify(value, depth = 0) {
  if (depth > MAX_REQUEST_DEPTH) {
    throw Object.assign(new Error("Request JSON is too deeply nested."), { code: "request_too_deep" });
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item ?? null, depth + 1)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key], depth + 1)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function hashValue(value) {
  return crypto.createHash("sha256").update(stableStringify(value)).digest("hex");
}

export function signPreview({ artifacts, items }) {
  const expires = Date.now() + 30 * 60 * 1000;
  const signature = crypto.createHmac("sha256", ADMIN_API_KEY)
    .update("wp-preview-v1:" + hashValue({ artifacts, items, expires })).digest("hex");
  return { expires, signature };
}

export function validPreview(preview, artifacts, items) {
  if (!ADMIN_API_KEY || !preview || !Number.isSafeInteger(preview.expires) ||
      preview.expires < Date.now() || !/^[a-f0-9]{64}$/.test(preview.signature || "")) return false;
  const expected = crypto.createHmac("sha256", ADMIN_API_KEY)
    .update("wp-preview-v1:" + hashValue({ artifacts, items, expires: preview.expires })).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(preview.signature, "hex"));
}

function readIdempotencyKey(req) {
  const value = String(req.get?.("idempotency-key") || "").trim();
  if (value && (value.length < 8 || value.length > 200)) throw Object.assign(new Error("Invalid Idempotency-Key length."), { code: "invalid_idempotency_key" });
  return value;
}

function idempotencyRecordKey({ route, slug, key }) {
  return crypto
    .createHash("sha256")
    .update(`${route}\n${slug}\n${key}`)
    .digest("hex");
}



export function withIdempotency({ route, getSlug }, handler) {
  return async (req, res, next) => {
    try {
      const key = readIdempotencyKey(req);
      if (!key) return await handler(req, res, next);

      const slug = toSlug(getSlug(req));
      const requestHash = hashValue({ body: req.body ?? null, params: req.params ?? null });
      const recordKey = idempotencyRecordKey({ route, slug, key });
      let existing = await readIdempotencyRecord(recordKey);
      if (!existing) {
        const reserved = await reserveIdempotencyRecord(recordKey, { requestHash, state: "pending", createdAt: new Date().toISOString() });
        if (!reserved) existing = await readIdempotencyRecord(recordKey);
        if (!reserved && !existing) throw new Error("Idempotency reservation unavailable.");
      }
      if (existing) {
        if (existing.requestHash !== requestHash) {
          logServerError("idempotency", new Error(`Key collision on ${route}/${slug}`));
          return sendApiError(res, {
            status: 409,
            type: "idempotency_error",
            code: "idempotency_key_reused_with_different_params",
            message: "Idempotency key reused with a different request."
          });
        }
        if (existing.state === "pending" || !Number.isInteger(existing.status)) {
          return sendApiError(res, { status: 409, code: "idempotency_pending", message: "Request is in progress or requires reconciliation." });
        }
        return res.status(existing.status).json(existing.response);
      }

      let status = 200;
      let response;
      const proxyRes = Object.create(res);
      proxyRes.setHeader = (...args) => res.setHeader(...args);
      proxyRes.status = (code) => {
        status = code;
        return proxyRes;
      };
      proxyRes.json = (payload) => {
        response = payload;
        return proxyRes;
      };

      await handler(req, proxyRes, next);
      if (response === undefined) return undefined;
      if (status >= 500) return res.status(status).json(response);

      await writeIdempotencyRecord(recordKey, {
        route,
        slug,
        requestHash,
        state: "completed",
        status,
        response,
        createdAt: new Date().toISOString()
      });
      return res.status(status).json(response);
    } catch (error) {
      if (error.code === "request_too_deep" || error.code === "invalid_idempotency_key") {
        return sendApiError(res, { status: 400, code: error.code, message: error.message });
      }
      return sendSafeError(res, {
        status: 500,
        message: "Failed to process idempotent request.",
        context: "idempotency",
        error
      });
    }
  };
}

