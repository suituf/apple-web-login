import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerName = String(process.env.WORKER_NAME || "apple-web-login-api").trim();
if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workerName)) {
  throw new Error("WORKER_NAME 只能包含小写字母、数字和连字符");
}

const sourceBaseUrl = String(
  process.env.SOURCE_BASE_URL || "http://113.62.133.68:18081",
)
  .trim()
  .replace(/\/+$/, "");
const sourceUrl = new URL(sourceBaseUrl);
if (!["http:", "https:"].includes(sourceUrl.protocol)) {
  throw new Error("SOURCE_BASE_URL 必须使用 http 或 https");
}

const owner = String(process.env.GITHUB_REPOSITORY_OWNER || "").trim();
const pagesOrigin = String(
  process.env.PAGES_ORIGIN ||
    (owner ? `https://${owner.toLowerCase()}.github.io` : ""),
)
  .trim()
  .replace(/\/+$/, "");
if (!pagesOrigin) {
  throw new Error("缺少 GITHUB_REPOSITORY_OWNER 或 PAGES_ORIGIN");
}
const parsedPagesOrigin = new URL(pagesOrigin);
if (parsedPagesOrigin.protocol !== "https:") {
  throw new Error("PAGES_ORIGIN 必须是 HTTPS 地址");
}

const allowedOrigins = String(
  process.env.ALLOWED_ORIGINS || pagesOrigin,
)
  .split(",")
  .map((item) => item.trim().replace(/\/+$/, ""))
  .filter(Boolean);
if (allowedOrigins.length === 0) {
  throw new Error("ALLOWED_ORIGINS 不能为空");
}

const tomlString = (value) => JSON.stringify(String(value));
const content = [
  `name = ${tomlString(workerName)}`,
  `main = "src/worker.mjs"`,
  `compatibility_date = "2026-12-16"`,
  `workers_dev = true`,
  ``,
  `[vars]`,
  `SOURCE_BASE_URL = ${tomlString(sourceBaseUrl)}`,
  `ALLOWED_ORIGINS = ${tomlString(allowedOrigins.join(","))}`,
  ``,
].join("\n");

const destination = path.join(root, "wrangler.generated.toml");
writeFileSync(destination, content, "utf8");
console.log(`已生成 ${destination}`);
