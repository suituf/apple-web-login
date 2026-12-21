const token = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function cloudflare(path) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return {
    status: response.status,
    success: payload?.success === true,
    result: payload?.result,
    errorCodes: Array.isArray(payload?.errors)
      ? payload.errors.map((item) => item.code).filter(Boolean)
      : [],
  };
}

console.log(
  JSON.stringify({
    token_present: token.length > 0,
    token_length: token.length,
    token_has_bearer_prefix: /^Bearer\s/i.test(token),
    account_id_present: accountId.length > 0,
    account_id_length: accountId.length,
    account_id_format_valid: /^[a-f0-9]{32}$/i.test(accountId),
  }),
);

if (!token || !accountId) {
  fail("Cloudflare secrets are missing.");
} else if (/^Bearer\s/i.test(token)) {
  fail("CLOUDFLARE_API_TOKEN must not include the Bearer prefix.");
} else if (!/^[a-f0-9]{32}$/i.test(accountId)) {
  fail(
    "CLOUDFLARE_ACCOUNT_ID must be the 32-character Account ID, not a Zone ID or label.",
  );
} else {
  const verify = await cloudflare("/user/tokens/verify");
  console.log(
    JSON.stringify({
      token_verify_http: verify.status,
      token_verify_success: verify.success,
      token_status: verify.result?.status || null,
      token_verify_error_codes: verify.errorCodes,
    }),
  );
  if (!verify.success || verify.result?.status !== "active") {
    fail("CLOUDFLARE_API_TOKEN is invalid, expired, or revoked.");
  }

  const tokenId = String(verify.result?.id || "").trim();
  if (tokenId) {
    const tokenDetails = await cloudflare(
      `/user/tokens/${encodeURIComponent(tokenId)}`,
    );
    const permissionNames = tokenDetails.success
      ? (tokenDetails.result?.policies || [])
          .flatMap((policy) => policy.permission_groups || [])
          .map((group) => String(group.name || "").trim())
          .filter(Boolean)
      : [];
    console.log(
      JSON.stringify({
        token_policy_query_http: tokenDetails.status,
        token_policy_query_success: tokenDetails.success,
        permission_names: permissionNames,
        token_policy_error_codes: tokenDetails.errorCodes,
      }),
    );
  }

  const accounts = await cloudflare("/accounts?per_page=50");
  const visibleAccounts = Array.isArray(accounts.result) ? accounts.result : [];
  console.log(
    JSON.stringify({
      accounts_http: accounts.status,
      accounts_query_success: accounts.success,
      visible_account_count: visibleAccounts.length,
      configured_account_visible: visibleAccounts.some(
        (item) => String(item.id || "").toLowerCase() === accountId.toLowerCase(),
      ),
      accounts_error_codes: accounts.errorCodes,
    }),
  );

  const workers = await cloudflare(
    `/accounts/${encodeURIComponent(accountId)}/workers/scripts`,
  );
  console.log(
    JSON.stringify({
      workers_http: workers.status,
      workers_access_success: workers.success,
      workers_error_codes: workers.errorCodes,
    }),
  );
  if (!workers.success) {
    fail(
      "The token cannot access Workers in this account. Grant Account / Workers Scripts / Edit to the same account as CLOUDFLARE_ACCOUNT_ID.",
    );
  } else if (
    accounts.success &&
    visibleAccounts.length > 0 &&
    !visibleAccounts.some(
      (item) => String(item.id || "").toLowerCase() === accountId.toLowerCase(),
    )
  ) {
    fail(
      "The Account ID does not match any account visible to this token.",
    );
  }
}
