import {
  cpSync,
  existsSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDirectory = path.join(root, "public");
const outputDirectory = path.join(root, "dist");
if (!existsSync(sourceDirectory)) {
  throw new Error("找不到 public 目录");
}
if (
  outputDirectory === root ||
  !outputDirectory.startsWith(`${root}${path.sep}`)
) {
  throw new Error("构建目录不安全");
}

const apiBaseUrl = String(process.env.LOGIN_API_BASE_URL || "")
  .trim()
  .replace(/\/+$/, "");
if (process.env.REQUIRE_API_BASE_URL === "1" && !apiBaseUrl) {
  throw new Error("LOGIN_API_BASE_URL 为空，无法生成网页配置");
}
if (apiBaseUrl) {
  const apiUrl = new URL(apiBaseUrl);
  if (!["https:", "http:"].includes(apiUrl.protocol)) {
    throw new Error("LOGIN_API_BASE_URL 必须使用 http 或 https");
  }
}
const turnstileSiteKey = String(
  process.env.TURNSTILE_SITE_KEY || "",
).trim();

rmSync(outputDirectory, { recursive: true, force: true });
cpSync(sourceDirectory, outputDirectory, { recursive: true });
const configContent = `window.LOGIN_CONFIG = ${JSON.stringify(
  {
    apiBaseUrl,
    turnstileSiteKey,
  },
  null,
  2,
)};\n`;
writeFileSync(path.join(outputDirectory, "config.js"), configContent, "utf8");
console.log(`已生成 GitHub Pages 构建目录：${outputDirectory}`);
