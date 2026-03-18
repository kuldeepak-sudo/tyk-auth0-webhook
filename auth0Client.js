// auth0Client.js — Auth0 Management API helper
// Fetches a fresh Management API token automatically using client credentials.
// This avoids expired/wrong-scope tokens in AUTH0_BEARER_TOKEN.

const axios = require("axios");

let cachedToken = null;
let tokenExpiresAt = 0;

/**
 * Fetch a fresh Auth0 Management API token using client credentials.
 * Caches it in memory until 60s before expiry.
 *
 * Required .env vars:
 *   AUTH0_M2M_CLIENT_ID     — client_id of your M2M app
 *   AUTH0_M2M_CLIENT_SECRET — client_secret of your M2M app
 *   AUTH0_API_AUDIENCE      — https://<tenant>.us.auth0.com/api/v2/
 */
async function getManagementToken() {
  const now = Date.now();

  if (cachedToken && now < tokenExpiresAt) {
    return cachedToken;
  }

  const { AUTH0_BASE_URL, AUTH0_M2M_CLIENT_ID, AUTH0_M2M_CLIENT_SECRET, AUTH0_API_AUDIENCE } = process.env;

  if (!AUTH0_M2M_CLIENT_ID || !AUTH0_M2M_CLIENT_SECRET) {
    throw new Error(
      "AUTH0_M2M_CLIENT_ID and AUTH0_M2M_CLIENT_SECRET must be set in .env"
    );
  }

  console.log("[auth0Client] Fetching fresh Management API token...");

  const response = await axios.post(`${AUTH0_BASE_URL}/oauth/token`, {
    client_id:     AUTH0_M2M_CLIENT_ID,
    client_secret: AUTH0_M2M_CLIENT_SECRET,
    audience:      AUTH0_API_AUDIENCE,
    grant_type:    "client_credentials",
  });

  cachedToken    = response.data.access_token;
  tokenExpiresAt = now + (response.data.expires_in - 60) * 1000; // refresh 60s early

  console.log("[auth0Client] Management API token acquired.");
  return cachedToken;
}

/**
 * Returns an axios instance with a fresh bearer token.
 */
async function mgmtClient() {
  const token = await getManagementToken();
  return axios.create({
    baseURL: process.env.AUTH0_BASE_URL,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });
}

/**
 * Find an existing Auth0 client by exact name. Returns client or null.
 */
async function findAuth0ClientByName(name) {
  const client = await mgmtClient();
  const response = await client.get("/api/v2/clients", {
    params: { fields: "client_id,name", include_fields: true },
  });

  const match = (response.data || []).find((c) => c.name === name);
  if (match) {
    console.log(`[auth0Client] Found existing client "${name}" → client_id: ${match.client_id}`);
  }
  return match || null;
}

/**
 * Create a new machine-to-machine client in Auth0.
 * Reuses existing client if one already exists with this name.
 */
async function createAuth0Client(appId, appName) {
  const clientName = `Tyk Portal - App ${appId} For DCR`;
  const client = await mgmtClient();

  const existing = await findAuth0ClientByName(clientName);
  if (existing) {
    console.log(`[auth0Client] Reusing existing client — client_id: ${existing.client_id}`);
    const full = await client.get(`/api/v2/clients/${existing.client_id}`, {
      params: { fields: "client_id,client_secret", include_fields: true },
    });
    return full.data;
  }

  console.log(`[auth0Client] Creating new Auth0 client "${clientName}"`);
  const response = await client.post("/api/v2/clients", {
    name:         clientName,
    description:  "Auto-provisioned via Tyk EDP",
    app_type:     "non_interactive",
    grant_types:  ["client_credentials"],
  });
  return response.data;
}

/**
 * Grant a client access to the Management API.
 * Safe to call multiple times — skips if grant already exists.
 */
async function createClientGrant(clientId) {
  const audience = process.env.AUTH0_API_AUDIENCE;
  if (!audience) throw new Error("AUTH0_API_AUDIENCE is not set in .env");

  const client = await mgmtClient();

  const existing = await client.get("/api/v2/client-grants", {
    params: { client_id: clientId, audience },
  });

  if (existing.data && existing.data.length > 0) {
    console.log(`[auth0Client] Client-grant already exists for ${clientId}, skipping.`);
    return existing.data[0];
  }

  console.log(`[auth0Client] Creating client-grant → client: ${clientId}, audience: ${audience}`);
  const response = await client.post("/api/v2/client-grants", {
    client_id:    clientId,
    audience,
    scope: [
      "read:clients",
      "create:clients",
      "read:client_grants",
      "create:client_grants",
      "update:client_grants",
    ],
    subject_type: "client",
  });
  return response.data;
}

module.exports = { createAuth0Client, createClientGrant };