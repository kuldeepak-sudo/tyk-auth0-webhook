// edpClient.js — Tyk EDP API helper

const axios = require("axios");

const edpClient = axios.create({
  baseURL: process.env.EDP_BASE_URL,
  headers: {
    Authorization: process.env.EDP_AUTHORIZATION,
    "Content-Type": "application/json",
  },
});

/** Fetch a single access request by ID */
async function getAccessRequest(accessRequestId) {
  const response = await edpClient.get(`/portal-api/access_requests/${accessRequestId}`);
  return response.data;
}

/** Fetch the app record by app ID */
async function getApp(appId) {
  const response = await edpClient.get(`/portal-api/apps/${appId}`);
  return response.data;
}

/** Fetch existing custom credentials for an app */
async function getCustomCredentials(appId) {
  const response = await edpClient.get(`/portal-api/apps/${appId}/custom_credentials`);
  return response.data || [];
}

/** Fetch a plan by ID */
async function getPlan(planId) {
  const response = await edpClient.get(`/portal-api/plans/${planId}`);
  return response.data;
}

/** Fetch all products and return the ones matching the given IDs */
async function getProducts(productIds = []) {
  const response = await edpClient.get(`/portal-api/products`);
  const all = response.data || [];
  if (!productIds.length) return all;
  return all.filter((p) => productIds.includes(p.ID || p.id));
}

/** Fetch a user by ID */
async function getUser(userId) {
  const response = await edpClient.get(`/portal-api/users/${userId}`);
  return response.data;
}

/**
 * Inject fully-populated custom credentials into an EDP app.
 *
 * Payload shape:
 * {
 *   Alias, Type, CredentialKey, CredentialSecret,
 *   PlanID, ProductIDs, ProviderID,
 *   AuthTokenType, AuthenticationMethod, ClientTypeID, KeyID
 * }
 */
async function injectCustomCredentials(appId, accessRequestId, clientId, clientSecret, extras = {}) {
  const alias = `auth0-credentials-${accessRequestId}`;

  const body = {
    Alias:                alias,
    Type:                 "CREDENTIAL_TYPE_CUSTOM",
    CredentialKey:        clientId,
    CredentialSecret:     clientSecret,
    // Populated from plan/product/user lookups
    PlanID:               extras.planId        || 0,
    ProductIDs:           extras.productIds    || null,
    ProviderID:           extras.providerId    || null,
    // Standard fields
    AuthTokenType:        extras.authTokenType       || null,
    AuthenticationMethod: extras.authenticationMethod || null,
    ClientTypeID:         extras.clientTypeId        || 0,
    KeyID:                extras.keyId               || null,
  };

  console.log(`[edpClient] Injecting credentials with alias "${alias}"`);
  console.log("[edpClient] Credential payload:", JSON.stringify(body, null, 2));

  const response = await edpClient.post(
    `/portal-api/apps/${appId}/custom_credentials`,
    body
  );
  return response.data;
}



/**
 * Update an access request — merges the supplied fields into the full
 * existing record so no fields (User, Plan, Products, etc.) are lost.
 *
 * Pass { Status: "approved" } to approve, or any other fields to enrich.
 */
async function updateAccessRequest(accessRequestId, fields = {}) {
  const current = await getAccessRequest(accessRequestId);

  const body = {
    ...current,   // preserve every existing field
    ...fields,    // apply caller overrides on top
  };

  console.log(`[edpClient] Updating access request ${accessRequestId}:`, JSON.stringify(fields));
  const response = await edpClient.put(
    `/portal-api/access_requests/${accessRequestId}`,
    body
  );
  return response.data;
}

/**
 * Approve an access request — convenience wrapper around updateAccessRequest.
 */
async function approveAccessRequest(accessRequestId) {
  return updateAccessRequest(accessRequestId, { Status: "approved" });
}

module.exports = {
  getAccessRequest,
  getApp,
  getCustomCredentials,
  getPlan,
  getProducts,
  getUser,
  injectCustomCredentials,
  updateAccessRequest,
  approveAccessRequest,
};