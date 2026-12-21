import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { handleApiRequest } from "./login-core.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.resolve(currentDir, "..", "public");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8787);
const maxRequestBytes = 32 * 1024;

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

async function readRequestBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxRequestBytes) {
      const error = new Error("请求内容过大");
      error.code = "BODY_TOO_LARGE";
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function toFetchHeaders(rawHeaders) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }
  return headers;
}

async function serveStatic(request, response, pathname) {
  if (!["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Method Not Allowed");
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Bad Request");
    return;
  }
  const relativePath = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const targetPath = path.resolve(publicRoot, relativePath);
  if (
    targetPath !== publicRoot &&
    !targetPath.startsWith(`${publicRoot}${path.sep}`)
  ) {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Forbidden");
    return;
  }
  let filePath = targetPath;
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = path.join(filePath, "index.html");
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not Found");
    return;
  }
  try {
    const content = await readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": mimeTypes[extension] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not Found");
  }
}

const server = createServer(async (request, response) => {
  try {
    const origin = `http://${request.headers.host || `${host}:${port}`}`;
    const requestUrl = new URL(request.url || "/", origin);
    if (requestUrl.pathname.startsWith("/api/")) {
      let body;
      if (!["GET", "HEAD"].includes(request.method || "GET")) {
        try {
          body = await readRequestBody(request);
        } catch (error) {
          if (error.code === "BODY_TOO_LARGE") {
            response.writeHead(413, {
              "Content-Type": "application/json; charset=utf-8",
            });
            response.end(JSON.stringify({ ok: false, error: "请求内容过大" }));
            return;
          }
          throw error;
        }
      }
      const webRequest = new Request(requestUrl, {
        method: request.method,
        headers: toFetchHeaders(request.headers),
        body: body?.length ? body : undefined,
      });
      const apiResponse = await handleApiRequest(webRequest, {
        SOURCE_BASE_URL:
          process.env.SOURCE_BASE_URL || "http://113.62.133.68:18081",
        ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "",
        TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY || "",
        RATE_LIMIT_PER_MINUTE: process.env.RATE_LIMIT_PER_MINUTE || "20",
      });
      const headers = Object.fromEntries(apiResponse.headers.entries());
      response.writeHead(apiResponse.status, headers);
      response.end(Buffer.from(await apiResponse.arrayBuffer()));
      return;
    }
    await serveStatic(request, response, requestUrl.pathname);
  } catch {
    if (!response.headersSent) {
      response.writeHead(500, {
        "Content-Type": "application/json; charset=utf-8",
      });
    }
    response.end(JSON.stringify({ ok: false, error: "服务器处理请求失败" }));
  }
});

server.listen(port, host, () => {
  console.log(`Apple Web Login 已启动：http://${host}:${port}`);
});
