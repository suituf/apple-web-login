import { encryptLoginPassword, RSA_MAX_PASSWORD_BYTES } from "./rsa.mjs";

export const DEFAULT_SOURCE_BASE_URL = "http://113.62.133.68:18081";
export const APP_LOGIN_ENDPOINT = "/api/appLogin/appLogin";

const textEncoder = new TextEncoder();
const MAX_BODY_BYTES = 8192;
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map();

function cleanMessage(value, fallback, maximum = 200) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (text || fallback).slice(0, maximum);
}

function jsonResponse(status, body, corsOrigin, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extraHeaders,
  });
  if (corsOrigin) {
    headers.set("Access-Control-Allow-Origin", corsOrigin);
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function resolveCorsOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return { allowed: true, header: null };
  const selfOrigin = new URL(request.url).origin;
  const configured = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const allowed = origin === selfOrigin || configured.includes(origin);
  return { allowed, header: allowed ? origin : null };
}

function allowAttempt(request, env) {
  const limit = Number(env.RATE_LIMIT_PER_MINUTE ?? 20);
  if (!Number.isFinite(limit) || limit <= 0) return true;
  const key = String(
    request.headers.get("CF-Connecting-IP") ||
      request.headers.get("X-Forwarded-For") ||
      "local",
  ).split(",")[0].trim();
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= limit) return false;
  existing.count += 1;
  return true;
}

export function resetRateLimiter() {
  rateBuckets.clear();
}

export function validateLoginInput(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "请求格式不正确" };
  }
  const username = String(payload.username ?? "").trim();
  const password = String(payload.password ?? "");
  if (!username) return { ok: false, error: "请输入登录账号" };
  if (username.length > 100 || /[\u0000-\u001f\u007f]/.test(username)) {
    return { ok: false, error: "登录账号格式不正确" };
  }
  if (!password) return { ok: false, error: "请输入登录密码" };
  const passwordBytes = textEncoder.encode(password).length;
  if (passwordBytes > RSA_MAX_PASSWORD_BYTES) {
    return { ok: false, error: "登录密码过长" };
  }
  return { ok: true, username, password };
}

async function verifyTurnstile(payload, request, env, fetchImpl) {
  const secret = String(env.TURNSTILE_SECRET_KEY || "").trim();
  if (!secret) return { ok: true };
  const token = String(payload.turnstileToken || "").trim();
  if (!token) return { ok: false, error: "请先完成人机验证" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const form = new URLSearchParams({
      secret,
      response: token,
      remoteip: String(request.headers.get("CF-Connecting-IP") || ""),
    });
    const response = await fetchImpl(
      String(
        env.TURNSTILE_VERIFY_URL ||
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      ),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        signal: controller.signal,
      },
    );
    const result = await response.json();
    return result?.success === true
      ? { ok: true }
      : { ok: false, error: "人机验证未通过，请重试" };
  } catch {
    return { ok: false, error: "人机验证服务暂时不可用" };
  } finally {
    clearTimeout(timer);
  }
}

export async function loginAgainstSource({
  username,
  password,
  sourceBaseUrl = DEFAULT_SOURCE_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20_000,
}) {
  const baseUrl = String(sourceBaseUrl || DEFAULT_SOURCE_BASE_URL).replace(
    /\/+$/,
    "",
  );
  let encryptedPassword;
  try {
    encryptedPassword = encryptLoginPassword(password);
  } catch {
    return {
      success: false,
      message: "登录密码无法加密，请检查密码长度",
      invalid_input: true,
    };
  }

  const controller = new AbortController();
  const safeTimeout = Math.min(
    30_000,
    Math.max(1000, Number(timeoutMs) || 20_000),
  );
  const timer = setTimeout(() => controller.abort(), safeTimeout);
  let response;
  try {
    response = await fetchImpl(`${baseUrl}${APP_LOGIN_ENDPOINT}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json; charset=UTF-8",
        Origin: baseUrl,
        Referer: `${baseUrl}/dingding/`,
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) " +
          "AppleWebKit/605.1.15 Mobile/15E148",
        "X-Requested-With": "com.hongixn.wgh",
        Authorization: "null",
      },
      body: JSON.stringify({
        username,
        password: encryptedPassword,
        tenantAccount: "default",
      }),
      signal: controller.signal,
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return {
      success: false,
      message: timedOut
        ? "登录服务响应超时，请稍后重试"
        : "登录服务暂时不可用，请稍后重试",
      service_unavailable: true,
    };
  } finally {
    clearTimeout(timer);
  }

  let rawText;
  try {
    rawText = await response.text();
  } catch {
    return {
      success: false,
      message: "登录服务返回异常，请稍后重试",
      service_unavailable: true,
    };
  }

  let payload = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const upstreamMessage =
      payload && typeof payload === "object"
        ? payload.msg || payload.message
        : "";
    const fallbackMessage =
      response.status === 401
        ? "账号或密码错误，请检查后重试"
        : response.status === 403
          ? "登录服务被源站拒绝，请联系管理员"
          : `登录失败（HTTP ${response.status}）`;
    return {
      success: false,
      message: cleanMessage(
        upstreamMessage,
        fallbackMessage,
      ),
      upstream_status: response.status,
    };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      success: false,
      message: "登录服务返回格式异常，请稍后重试",
      service_unavailable: true,
    };
  }
  if (!payload.token) {
    return {
      success: false,
      message: cleanMessage(
        payload.msg || payload.message,
        "账号或密码错误，请检查后重试",
      ),
      upstream_status: response.status,
      upstream_code:
        typeof payload.code === "string" || typeof payload.code === "number"
          ? payload.code
          : undefined,
    };
  }
  return { success: true, message: "登录成功" };
}

export async function handleApiRequest(request, env = {}) {
  const url = new URL(request.url);
  const cors = resolveCorsOrigin(request, env);
  if (!cors.allowed) {
    return jsonResponse(403, { ok: false, error: "请求来源不允许" }, null);
  }
  if (request.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
    });
    if (cors.header) {
      headers.set("Access-Control-Allow-Origin", cors.header);
      headers.set("Vary", "Origin");
    }
    return new Response(null, { status: 204, headers });
  }

  if (url.pathname === "/api/health") {
    if (request.method !== "GET") {
      return jsonResponse(405, { ok: false, error: "请求方法不允许" }, cors.header, {
        Allow: "GET",
      });
    }
    return jsonResponse(
      200,
      { ok: true, service: "apple-web-login", time: new Date().toISOString() },
      cors.header,
    );
  }

  if (url.pathname !== "/api/login") {
    return jsonResponse(404, { ok: false, error: "接口不存在" }, cors.header);
  }
  if (request.method !== "POST") {
    return jsonResponse(405, { ok: false, error: "请求方法不允许" }, cors.header, {
      Allow: "POST",
    });
  }
  if (!allowAttempt(request, env)) {
    return jsonResponse(
      429,
      { ok: false, error: "请求过于频繁，请稍后再试" },
      cors.header,
    );
  }

  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return jsonResponse(413, { ok: false, error: "请求内容过大" }, cors.header);
  }
  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse(400, { ok: false, error: "无法读取请求内容" }, cors.header);
  }
  if (textEncoder.encode(rawBody).length > MAX_BODY_BYTES) {
    return jsonResponse(413, { ok: false, error: "请求内容过大" }, cors.header);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, { ok: false, error: "请求格式不正确" }, cors.header);
  }
  const validated = validateLoginInput(payload);
  if (!validated.ok) {
    return jsonResponse(400, { ok: false, error: validated.error }, cors.header);
  }

  const fetchImpl = env.fetchImpl || globalThis.fetch;
  const turnstile = await verifyTurnstile(payload, request, env, fetchImpl);
  if (!turnstile.ok) {
    return jsonResponse(403, { ok: false, error: turnstile.error }, cors.header);
  }

  const result = await loginAgainstSource({
    username: validated.username,
    password: validated.password,
    sourceBaseUrl: env.SOURCE_BASE_URL || DEFAULT_SOURCE_BASE_URL,
    fetchImpl,
    timeoutMs: env.LOGIN_TIMEOUT_MS || 20_000,
  });
  if (result.invalid_input) {
    return jsonResponse(400, { ok: false, error: result.message }, cors.header);
  }
  if (result.service_unavailable) {
    return jsonResponse(502, { ok: false, error: result.message }, cors.header);
  }
  return jsonResponse(
    200,
    {
      ok: true,
      result: {
        success: result.success === true,
        message: result.message,
        ...(result.upstream_status !== undefined
          ? { upstream_status: result.upstream_status }
          : {}),
        ...(result.upstream_code !== undefined
          ? { upstream_code: result.upstream_code }
          : {}),
      },
    },
    cors.header,
  );
}
