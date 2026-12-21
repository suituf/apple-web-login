import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function freePort() {
  const server = createNetServer();
  const port = await listen(server);
  await close(server);
  return port;
}

async function waitForHealth(url) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch {
      // The child process may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("本地服务未在预期时间内启动");
}

test("local server serves the page and proxies login without leaking token", async (t) => {
  let upstreamPayload = null;
  const upstream = createServer(async (request, response) => {
    for await (const chunk of request) {
      upstreamPayload = JSON.parse(chunk.toString("utf8"));
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        token: "integration-secret-token",
        passwordStatus: 1,
      }),
    );
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));

  const proxyPort = await freePort();
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  const child = spawn(process.execPath, ["src/local-server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(proxyPort),
      SOURCE_BASE_URL: `http://127.0.0.1:${upstreamPort}`,
      TURNSTILE_SECRET_KEY: "",
      RATE_LIMIT_PER_MINUTE: "50",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (!child.killed) child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) resolve();
      else child.once("exit", resolve);
    });
  });

  await waitForHealth(proxyUrl);
  const indexResponse = await fetch(`${proxyUrl}/`);
  const indexHtml = await indexResponse.text();
  assert.equal(indexResponse.status, 200);
  assert.match(indexHtml, /网格员网页登录/);

  const loginResponse = await fetch(`${proxyUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "18989977035",
      password: "Test@123",
    }),
  });
  const loginText = await loginResponse.text();
  const loginPayload = JSON.parse(loginText);

  assert.equal(loginResponse.status, 200);
  assert.deepEqual(loginPayload, {
    ok: true,
    result: { success: true, message: "登录成功" },
  });
  assert.equal(loginText.includes("integration-secret-token"), false);
  assert.equal(upstreamPayload.username, "18989977035");
  assert.equal(upstreamPayload.tenantAccount, "default");
  assert.notEqual(upstreamPayload.password, "Test@123");
  assert.ok(upstreamPayload.password.length >= 160);
});
