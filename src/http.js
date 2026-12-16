import crypto from "node:crypto";
import { isCorpus, isGenerationOptions } from "./contracts.js";
export const API_VERSION = "2026-06-11";
const ADMIN_API_KEY = String(process.env.ADMIN_API_KEY || "").trim();

export function observeRequest(req, res, next) {
  const start = performance.now();
  const inboundRequestId = String(req.get?.("x-request-id") || "").trim();
  const requestId = /^req_[a-zA-Z0-9_-]{8,80}$/.test(inboundRequestId)
    ? inboundRequestId : "req_" + crypto.randomUUID().replace(/-/g, "");
  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader("Request-Id", requestId);
  res.setHeader("API-Version", API_VERSION);
  res.on("finish", () => {
    if (!req.path.startsWith("/api/")) return;
    console.log(JSON.stringify({ event: "http_request", requestId,
      method: req.method, route: typeof req.route?.path === "string" ? req.route.path : "unmatched",
      status: res.statusCode, latencyMs: Math.round(performance.now() - start) }));
  });
  next();
}

export function logServerError(context, error) {
  console.error(JSON.stringify({ event: "request_error", context, kind: error instanceof Error ? "error" : "unknown" }));
}

export function sendSafeError(res, {
  status = 500,
  message = "Internal server error.",
  context = "server",
  error,
  type,
  code,
  param
}) {
  if (error) {
    logServerError(context, error);
  }
  return sendApiError(res, { status, message, type, code: code || context, param });
}

export function validateGeneration(res, items, options) {
  if (!isCorpus(items) || !isGenerationOptions(options)) {
    sendApiError(res, { status: 400, code: "invalid_generation_input", message: "Invalid corpus items or generation options." });
    return false;
  }
  return true;
}

function errorTypeForStatus(status) {
  if (status === 401) return "authentication_error";
  if (status === 403) return "authorization_error";
  if (status === 404) return "not_found_error";
  if (status === 409) return "idempotency_error";
  if (status === 429) return "rate_limit_error";
  if (status >= 500) return "api_error";
  return "invalid_request_error";
}

function responseRequestId(res) {
  if (!res.locals) res.locals = {};
  if (!res.locals.requestId) {
    res.locals.requestId = `req_${crypto.randomUUID().replace(/-/g, "")}`;
  }
  if (typeof res.setHeader === "function") {
    res.setHeader("Request-Id", res.locals.requestId);
    res.setHeader("API-Version", API_VERSION);
  }
  return res.locals.requestId;
}

export function sendApiError(res, {
  status = 400,
  message,
  type,
  code,
  param
}) {
  const requestId = responseRequestId(res);
  return res.status(status).json({
    error: message,
    request_id: requestId,
    error_details: {
      type: type || errorTypeForStatus(status),
      code: code || "invalid_request",
      message,
      ...(param ? { param } : {}),
      request_id: requestId
    }
  });
}

export function readAdminKey(req) {
  const headerValue = String(req.get?.("x-admin-key") || "").trim();
  if (headerValue) return headerValue;
  const authHeader = String(req.get?.("authorization") || "");
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  return bearerMatch ? bearerMatch[1].trim() : "";
}

export function requireAdminForMutation(req, res, next, expectedAdminKey = ADMIN_API_KEY) {
  res.setHeader("Cache-Control", "no-store");
  if (!expectedAdminKey) {
    return sendSafeError(res, {
      status: 503,
      message: "Admin actions are not configured.",
      context: "admin-auth"
    });
  }
  const digest = (value) => crypto.createHash("sha256").update(value).digest();
  if (!crypto.timingSafeEqual(digest(readAdminKey(req)), digest(expectedAdminKey))) {
    return sendSafeError(res, {
      status: 403,
      message: "Forbidden.",
      context: "admin-auth"
    });
  }
  return next();
}

