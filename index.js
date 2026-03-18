// index.js — Tyk EDP → Auth0 Provisioning Webhook + DCR Stub Server

require("dotenv").config();

const express = require("express");
const { provisionAccessRequest } = require("./provisioner");

// ── Validate required environment variables on startup ────────────────────────
const REQUIRED_ENV = [
  "EDP_BASE_URL",
  "EDP_AUTHORIZATION",
  "AUTH0_BASE_URL",
  "AUTH0_API_AUDIENCE",
  "AUTH0_M2M_CLIENT_ID",
  "AUTH0_M2M_CLIENT_SECRET",
];

const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missingEnv.length > 0) {
  console.error(
    `[startup] ❌ Missing required environment variables: ${missingEnv.join(", ")}`
  );
  process.exit(1);
}

const app = express();
app.use(express.json());

// ── Catch-all logger ──────────────────────────────────────────────────────────
app.use((req, _res, next) => {
  console.log(`\n[incoming] ${req.method} ${req.path}`);
  if (Object.keys(req.body || {}).length) {
    console.log("[incoming] Body:", JSON.stringify(req.body, null, 2));
  }
  next();
});

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ── HEAD handlers — Tyk Portal sends HEAD to validate the URL before saving ──
app.head("/webhook/access-request", (_req, res) => res.sendStatus(200));
app.head("/webhook",                (_req, res) => res.sendStatus(200));
app.head("/",                       (_req, res) => res.sendStatus(200));

// ═════════════════════════════════════════════════════════════════════════════
// DCR Stub — simulates an OpenID Connect Dynamic Client Registration server
// so Tyk EDP can discover and call /register during access-request approval.
//
// HOST is used to build the issuer/endpoint URLs returned in the well-known
// document. Override via DCR_HOST env var (defaults to host.docker.internal).
// ═════════════════════════════════════════════════════════════════════════════

const PORT     = process.env.PORT     || 4000;
const DCR_HOST = process.env.DCR_HOST || "host.docker.internal";

// Built once at startup so the URLs are consistent.
const WELL_KNOWN = {
  issuer:                                `http://${DCR_HOST}:${PORT}`,
  registration_endpoint:                 `http://${DCR_HOST}:${PORT}/register`,
  token_endpoint:                        `http://${DCR_HOST}:${PORT}/token`,
  grant_types_supported:                 ["client_credentials"],
  token_endpoint_auth_methods_supported: ["client_secret_post"],
  response_types_supported:              ["token"],
};

/**
 * GET /.well-known/openid-configuration
 * EDP fetches this first to discover the registration endpoint.
 */
app.get("/.well-known/openid-configuration", (_req, res) => {
  console.log("[dcr-stub] Serving well-known OpenID configuration");
  res.json(WELL_KNOWN);
});

/**
 * POST /register
 * EDP calls this during approval to "register" a client.
 * Returns stub credentials — real credentials were already injected into
 * the EDP app via POST /portal-api/apps/{id}/custom_credentials.
 */
app.post("/register", (req, res) => {
  const ts = new Date().toISOString();
  console.log(`[dcr-stub] POST /register called at ${ts}`);
  console.log("[dcr-stub] Request body:", JSON.stringify(req.body, null, 2));

  res.status(201).json({
    client_id:                    `stub-${Date.now()}`,
    client_secret:                `stub-secret-${Date.now()}`,
    grant_types:                  ["client_credentials"],
    token_endpoint_auth_method:   "client_secret_post",
  });
});

/**
 * POST /token  (optional — include if EDP ever calls the token endpoint)
 * Returns a minimal stub token response.
 */
app.post("/token", (req, res) => {
  console.log("[dcr-stub] POST /token called");
  res.json({
    access_token: `stub-token-${Date.now()}`,
    token_type:   "Bearer",
    expires_in:   3600,
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Webhook handler — EDP → Auth0 provisioning
// ═════════════════════════════════════════════════════════════════════════════

async function handleWebhook(req, res) {
  const payload = req.body || {};

  console.log("[webhook] ── Provisioning started ─────────────────────────");

  try {
    const result = await provisionAccessRequest(payload);

    return res.status(200).json({
      success: true,
      message: "Access request provisioned successfully.",
      data: result,
    });
  } catch (err) {
    console.error("[webhook] ❌ Provisioning failed:", err.message);

    if (err.response) {
      console.error("[webhook] Upstream status :", err.response.status);
      console.error(
        "[webhook] Upstream body  :",
        JSON.stringify(err.response.data, null, 2)
      );
    }

    return res.status(500).json({
      success: false,
      message: "Provisioning failed. Check server logs for details.",
      error: err.message,
    });
  }
}

app.post("/webhook/access-request", handleWebhook);
app.post("/webhook",                handleWebhook);
app.post("/",                       handleWebhook);

// ── Start server ──────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[startup] ✅ Server running on port ${PORT}`);
  console.log(`[startup]    EDP base URL  : ${process.env.EDP_BASE_URL}`);
  console.log(`[startup]    Auth0 base URL: ${process.env.AUTH0_BASE_URL}`);
  console.log(`[startup]    Webhook      : http://${DCR_HOST}:${PORT}/webhook/access-request`);
  console.log(`[startup]    DCR well-known: http://${DCR_HOST}:${PORT}/.well-known/openid-configuration`);
  console.log(`[startup]    DCR register : http://${DCR_HOST}:${PORT}/register`);
});
