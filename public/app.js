const config = {
  apiBaseUrl: "",
  turnstileSiteKey: "",
  ...(window.LOGIN_CONFIG || {}),
};
const apiBaseUrl = String(config.apiBaseUrl || "").replace(/\/+$/, "");
const turnstileSiteKey = String(config.turnstileSiteKey || "").trim();

const form = document.querySelector("#loginForm");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");
const togglePasswordButton = document.querySelector("#togglePassword");
const submitButton = document.querySelector("#submitButton");
const resultPanel = document.querySelector("#resultPanel");
const resultIcon = document.querySelector("#resultIcon");
const resultTitle = document.querySelector("#resultTitle");
const resultMessage = document.querySelector("#resultMessage");
const resultTime = document.querySelector("#resultTime");
const turnstileField = document.querySelector("#turnstileField");
const turnstileHint = document.querySelector("#turnstileHint");
const serviceStatus = document.querySelector("#serviceStatus");
const serviceStatusText = document.querySelector("#serviceStatusText");

let turnstileToken = "";
let turnstileWidgetId = null;
let loading = false;

function buildApiUrl(path) {
  return apiBaseUrl ? `${apiBaseUrl}${path}` : path;
}

function setLoading(nextLoading) {
  loading = nextLoading;
  submitButton.disabled = loading;
  submitButton.classList.toggle("loading", loading);
  submitButton.setAttribute("aria-busy", String(loading));
  usernameInput.readOnly = loading;
  passwordInput.readOnly = loading;
}

function clearResult() {
  resultPanel.className = "result-panel hidden";
  resultPanel.removeAttribute("data-kind");
}

function formatTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

async function checkServiceHealth() {
  if (!apiBaseUrl && location.hostname.endsWith(".github.io")) {
    serviceStatus.className = "status-chip offline";
    serviceStatusText.textContent = "服务未配置";
    return;
  }
  try {
    const response = await fetch(buildApiUrl("/api/health"), {
      cache: "no-store",
      credentials: "omit",
    });
    const payload = response.ok ? await response.json() : null;
    if (payload?.ok === true) {
      serviceStatus.className = "status-chip";
      serviceStatusText.textContent = "服务在线";
      return;
    }
    throw new Error("health check failed");
  } catch {
    serviceStatus.className = "status-chip offline";
    serviceStatusText.textContent = "服务不可用";
  }
}

function showResult(success, message, timestamp = new Date()) {
  resultPanel.className = `result-panel ${success ? "success" : "error"}`;
  resultPanel.dataset.kind = success ? "success" : "error";
  resultIcon.textContent = success ? "✓" : "!";
  resultTitle.textContent = success ? "登录成功" : "登录未成功";
  resultMessage.textContent = message || (success ? "已完成登录验证。" : "请检查后重试。");
  resultTime.textContent = `结果时间：${formatTime(timestamp)}`;
  resultPanel.focus({ preventScroll: true });
  if (typeof resultPanel.scrollIntoView === "function") {
    resultPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function resetTurnstile() {
  turnstileToken = "";
  if (
    turnstileWidgetId !== null &&
    window.turnstile &&
    typeof window.turnstile.reset === "function"
  ) {
    window.turnstile.reset(turnstileWidgetId);
  }
}

function loadTurnstile() {
  if (!turnstileSiteKey) return;
  turnstileField.classList.remove("hidden");
  const script = document.createElement("script");
  script.src =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  script.defer = true;
  script.onload = () => {
    if (!window.turnstile) {
      turnstileHint.textContent = "人机验证组件加载失败";
      return;
    }
    turnstileWidgetId = window.turnstile.render("#turnstileWidget", {
      sitekey: turnstileSiteKey,
      theme: "light",
      language: "zh-cn",
      callback: (token) => {
        turnstileToken = String(token || "");
        turnstileHint.textContent = "验证已通过";
      },
      "expired-callback": () => {
        turnstileToken = "";
        turnstileHint.textContent = "验证已过期，请重新完成";
      },
      "error-callback": () => {
        turnstileToken = "";
        turnstileHint.textContent = "验证失败，请重试";
      },
    });
  };
  script.onerror = () => {
    turnstileHint.textContent = "人机验证组件加载失败，请检查网络";
  };
  document.head.appendChild(script);
}

togglePasswordButton.addEventListener("click", () => {
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  togglePasswordButton.textContent = showing ? "显示" : "隐藏";
  togglePasswordButton.setAttribute("aria-label", showing ? "显示密码" : "隐藏密码");
  togglePasswordButton.setAttribute("aria-pressed", String(!showing));
});

for (const input of [usernameInput, passwordInput]) {
  input.addEventListener("input", () => {
    if (resultPanel.dataset.kind) clearResult();
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (loading) return;

  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!username) {
    showResult(false, "请输入登录账号");
    usernameInput.focus();
    return;
  }
  if (!password) {
    showResult(false, "请输入登录密码");
    passwordInput.focus();
    return;
  }
  if (turnstileSiteKey && !turnstileToken) {
    showResult(false, "请先完成人机验证");
    return;
  }
  if (!apiBaseUrl && location.hostname.endsWith(".github.io")) {
    showResult(false, "登录服务地址尚未配置，请联系管理员");
    return;
  }

  clearResult();
  setLoading(true);
  try {
    const response = await fetch(buildApiUrl("/api/login"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "omit",
      cache: "no-store",
      body: JSON.stringify({
        username,
        password,
        turnstileToken,
      }),
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || !payload || payload.ok === false) {
      throw new Error(payload?.error || `请求失败（HTTP ${response.status}）`);
    }
    const result = payload.result || {};
    const success = result.success === true;
    showResult(success, result.message);
    if (success) {
      passwordInput.value = "";
      passwordInput.type = "password";
      togglePasswordButton.textContent = "显示";
      togglePasswordButton.setAttribute("aria-label", "显示密码");
      togglePasswordButton.setAttribute("aria-pressed", "false");
    }
  } catch (error) {
    const message =
      error instanceof TypeError
        ? "无法连接登录服务，请检查网络后重试"
        : error.message || "登录服务暂时不可用";
    showResult(false, message);
  } finally {
    setLoading(false);
    resetTurnstile();
  }
});

checkServiceHealth();
loadTurnstile();
