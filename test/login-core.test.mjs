import test from "node:test";
import assert from "node:assert/strict";

import {
  handleApiRequest,
  resetRateLimiter,
  validateLoginInput,
} from "../src/login-core.mjs";

function jsonRequest(payload, origin) {
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  return new Request("https://api.example.test/api/login", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

test("validates account and password input", () => {
  assert.deepEqual(
    validateLoginInput({ username: " 18989977035 ", password: "Test@123" }),
    { ok: true, username: "18989977035", password: "Test@123" },
  );
  assert.equal(validateLoginInput({ username: "", password: "x" }).ok, false);
  assert.equal(validateLoginInput({ username: "x", password: "" }).ok, false);
  assert.equal(
    validateLoginInput({ username: "x", password: "a".repeat(118) }).ok,
    false,
  );
});

test("encrypts credentials, calls the App endpoint and hides the token", async () => {
  resetRateLimiter();
  let receivedRequest;
  const fakeFetch = async (url, options) => {
    receivedRequest = {
      url: String(url),
      headers: new Headers(options.headers),
      body: JSON.parse(options.body),
    };
    return new Response(
      JSON.stringify({
        token: "secret-token-that-must-not-leak",
        passwordStatus: 1,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const response = await handleApiRequest(
    jsonRequest({ username: "18989977035", password: "Test@123" }),
    {
      SOURCE_BASE_URL: "http://113.62.133.68:18081",
      fetchImpl: fakeFetch,
    },
  );
  const responseText = await response.text();
  const payload = JSON.parse(responseText);

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.result.success, true);
  assert.equal(payload.result.message, "登录成功");
  assert.equal(responseText.includes("secret-token"), false);
  assert.equal(receivedRequest.url, "http://113.62.133.68:18081/api/appLogin/appLogin");
  assert.equal(receivedRequest.body.username, "18989977035");
  assert.equal(receivedRequest.body.tenantAccount, "default");
  assert.notEqual(receivedRequest.body.password, "Test@123");
  assert.ok(receivedRequest.body.password.length >= 160);
  assert.equal(
    receivedRequest.headers.get("X-Requested-With"),
    "com.hongixn.wgh",
  );
  assert.equal(receivedRequest.headers.get("Authorization"), "null");
});

test("returns a clean failed login message without exposing upstream details", async () => {
  resetRateLimiter();
  const fakeFetch = async () =>
    new Response(JSON.stringify({ code: 500, msg: "账号或密码不正确" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const response = await handleApiRequest(
    jsonRequest({ username: "user", password: "wrong-password" }),
    { fetchImpl: fakeFetch },
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(payload, {
    ok: true,
    result: {
      success: false,
      message: "账号或密码不正确",
      upstream_status: 200,
      upstream_code: 500,
    },
  });
});

test("reports upstream access denial without blaming the credentials", async () => {
  resetRateLimiter();
  const fakeFetch = async () => new Response("", { status: 403 });
  const response = await handleApiRequest(
    jsonRequest({ username: "user", password: "wrong-password" }),
    { fetchImpl: fakeFetch },
  );
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(payload, {
    ok: true,
    result: {
      success: false,
      message: "登录服务被源站拒绝，请联系管理员",
      upstream_status: 403,
    },
  });
});

test("enforces allowed GitHub Pages origins", async () => {
  resetRateLimiter();
  const env = {
    ALLOWED_ORIGINS: "https://example.github.io",
    fetchImpl: async () =>
      new Response(JSON.stringify({ token: "ok" }), { status: 200 }),
  };
  const allowed = await handleApiRequest(
    jsonRequest({ username: "u", password: "p" }, "https://example.github.io"),
    env,
  );
  assert.equal(allowed.status, 200);
  assert.equal(
    allowed.headers.get("Access-Control-Allow-Origin"),
    "https://example.github.io",
  );

  const denied = await handleApiRequest(
    jsonRequest({ username: "u", password: "p" }, "https://evil.example"),
    env,
  );
  assert.equal(denied.status, 403);
});

test("requires Turnstile when a secret is configured", async () => {
  resetRateLimiter();
  let verificationCalled = false;
  const fakeFetch = async (url) => {
    if (String(url).includes("siteverify")) {
      verificationCalled = true;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ token: "ok" }), { status: 200 });
  };
  const env = {
    TURNSTILE_SECRET_KEY: "test-secret",
    fetchImpl: fakeFetch,
  };

  const missing = await handleApiRequest(
    jsonRequest({ username: "user", password: "pass" }),
    env,
  );
  assert.equal(missing.status, 403);
  assert.equal(verificationCalled, false);

  const verified = await handleApiRequest(
    jsonRequest({
      username: "user",
      password: "pass",
      turnstileToken: "valid-token",
    }),
    env,
  );
  assert.equal(verified.status, 200);
  assert.equal(verificationCalled, true);
});
