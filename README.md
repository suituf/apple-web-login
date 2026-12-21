# 网格员网页登录

为无法安装 App 的 iPhone、iPad 及其他设备提供的网页登录入口。用户只需输入
账号和密码，系统调用与 App 相同的登录接口并返回登录结果。

## 重要部署说明

GitHub Pages 只能托管静态文件，不能运行后端代理。源站登录接口目前是 HTTP，
而 GitHub Pages 默认使用 HTTPS，浏览器会阻止 HTTPS 页面直接访问 HTTP 接口。

因此本项目采用以下部署结构：

```text
iPhone / Safari / 微信浏览器
          │ HTTPS
          ▼
GitHub Pages 静态登录页面
          │ HTTPS + 仅允许指定页面来源
          ▼
Cloudflare Worker 登录代理
          │ 使用 RSA 公钥加密密码
          ▼
App 登录接口 /api/appLogin/appLogin
```

代码仓库和自动发布流程放在 GitHub；网页由 GitHub Pages 发布，HTTPS 登录代理
可在配置 Cloudflare 凭据后，通过同一个仓库中的 GitHub Actions 发布到
Cloudflare Workers。

## 功能

- iPhone Safari 自适应登录页面。
- 输入账号和密码进行登录。
- 使用源站 App 登录接口和相同 RSA 公钥加密密码。
- 页面明确显示成功或失败结果及结果时间。
- 密码不写入日志，不保存到数据库，也不写入浏览器存储。
- 源站返回的登录令牌只在后端判断登录是否成功，不返回给浏览器。
- 限制请求大小、账号长度、密码长度和请求来源。
- 可配置 Cloudflare Turnstile 人机验证，防止公开接口被滥用。
- GitHub Actions 自动测试、发布 GitHub Pages 并部署登录代理。

## 本地运行

需要 Node.js 20 或更高版本，无需安装第三方依赖。

```powershell
cd "A:\Codex\2026-12-04\http-113-62-133-68-18081\outputs\apple_web_login"
npm test
npm start
```

浏览器打开 <http://127.0.0.1:8787>。

本地服务默认监听 `127.0.0.1`，不会直接暴露到局域网。可以通过环境变量临时修改：

```powershell
$env:SOURCE_BASE_URL = "http://113.62.133.68:18081"
$env:PORT = "8787"
npm start
```

## 发布到 GitHub

### 1. 创建 GitHub 仓库并推送代码

在 GitHub 新建一个空仓库，然后在 `apple_web_login` 目录执行：

```powershell
git init -b main
git add .
git commit -m "Add web login for iOS users"
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

如果仓库不是放在根目录，请把 `apple_web_login` 目录单独作为一个仓库。

### 2. 开启 GitHub Pages

在仓库 `Settings → Pages` 中，把 Source 设置为 `GitHub Actions`。推送代码到
`main` 后，`Deploy GitHub Pages` 工作流会运行测试并发布静态页面。

此时网页可以打开，但尚未配置登录代理，页面会显示“服务未配置”。

### 3. 配置 Cloudflare 登录代理

1. 登录 Cloudflare，进入 Workers & Pages。
2. 创建 API Token，权限至少包含 `Workers Scripts:Edit`。
3. 记录 Cloudflare Account ID。
4. 在 GitHub 仓库的 `Settings → Secrets and variables → Actions` 中添加：
   - `CLOUDFLARE_API_TOKEN`：Cloudflare API Token。
   - `CLOUDFLARE_ACCOUNT_ID`：Cloudflare Account ID。

### 4. 部署登录代理并连接网页

在 GitHub Actions 中手动运行 `Deploy Login API`。完成部署后，从任务摘要中
复制 Worker 地址，并把它保存为 Actions 变量：

| 变量 | 说明 |
| --- | --- |
| `LOGIN_API_BASE_URL` | Cloudflare Worker 的完整 HTTPS 地址 |

保存变量后，重新运行 `Deploy GitHub Pages`，网页会重新构建并连接登录代理。

### 5. Actions 变量

在 `Settings → Secrets and variables → Actions → Variables` 中可设置：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SOURCE_BASE_URL` | `http://113.62.133.68:18081` | App 登录源站地址 |
| `WORKER_NAME` | `apple-web-login-api` | Cloudflare Worker 名称 |
| `LOGIN_API_BASE_URL` | 空 | 登录代理的完整 HTTPS 地址 |
| `PAGES_ORIGIN` | `https://<仓库所有者>.github.io` | 自定义 GitHub Pages 域名来源 |
| `TURNSTILE_SITE_KEY` | 空 | Turnstile 前端 Site Key |

### 6. 获取访问地址

发布完成后，在 Actions 的部署结果或仓库 Pages 页面获取最终访问地址，格式通常为：

```text
https://<GitHub用户名>.github.io/<仓库名>/
```

### 7. 可选：启用人机验证

公开部署强烈建议开启 Turnstile：

1. 在 Cloudflare 创建 Turnstile 站点，把 GitHub Pages 域名加入允许列表。
2. 将 Site Key 保存为 GitHub Actions 变量 `TURNSTILE_SITE_KEY`。
3. 在 Cloudflare Worker 设置中添加加密 Secret：`TURNSTILE_SECRET_KEY`。
4. 重新运行 `Deploy GitHub Pages` 发布网页。

只有同时配置 Site Key 和 Worker Secret 后，登录接口才要求人机验证。

## 安全说明

- 浏览器到 Cloudflare Worker 的连接使用 HTTPS。
- 密码在后端使用 App 的 RSA 公钥加密后才发送给源站。
- 账号和密码不会写入日志、数据库或浏览器 `localStorage`。
- 源站返回的 `token` 不会发送到浏览器，只用于判断是否登录成功。
- Worker 只允许配置的 GitHub Pages 来源进行跨域调用。
- 接口默认限制单实例每分钟 20 次请求，并限制请求体为 8 KB。
- 源站本身目前只提供 HTTP，Worker 到源站这一段仍为该源站的原始 HTTP
  连接；登录密码已 RSA 加密，但账号名不加密。若源站以后提供 HTTPS，只需把
  `SOURCE_BASE_URL` 改为 HTTPS 地址。

公网部署前请确认您有权代表该组织向目标用户提供此登录入口，并遵守源站系统的
使用规定。

## 目录结构

```text
apple_web_login/
├─ public/                         登录网页静态文件
├─ src/
│  ├─ rsa.mjs                      App 登录公钥 RSA 加密
│  ├─ login-core.mjs               登录代理、校验、CORS、限流
│  ├─ worker.mjs                   Cloudflare Worker 入口
│  └─ local-server.mjs             本地调试服务
├─ scripts/
│  ├─ build-pages.mjs              生成 GitHub Pages 构建目录
│  └─ prepare-wrangler.mjs         生成部署配置
├─ test/                           自动化测试
├─ .github/workflows/
│  ├─ deploy.yml                   GitHub Pages 自动发布
│  └─ deploy-worker.yml            可选 HTTPS 登录代理发布
├─ wrangler.toml                   Cloudflare Worker 配置
└─ package.json
```
