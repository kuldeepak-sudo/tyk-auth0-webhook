// provisioner.js — Orchestrates the full EDP → Auth0 → EDP provisioning flow

const {
  getAccessRequest,
  getApp,
  getCustomCredentials,
  getPlan,
  getProducts,
  getUser,
  injectCustomCredentials,
} = require("./edpClient");

const { createAuth0Client, createClientGrant } = require("./auth0Client");

/**
 * Run the full provisioning sequence for a new access request.
 *
 * Webhook payload shape:
 * {
 *   "Event": "AccessRequestCreated",
 *   "Message": {
 *     "ID": 21,         ← access_request_id
 *     "AppID": 18,      ← app id
 *     "ByUser": 1,      ← user id
 *     "PlanID": 5,      ← plan id
 *     "ProductIDs": [4] ← product ids
 *   }
 * }
 */
async function provisionAccessRequest(webhookPayload = {}) {
  const msg = webhookPayload.Message || {};

  // ── Step 1: Extract IDs from webhook payload ───────────────────────────────
  const accessRequestId = msg.ID;
  const appId           = msg.AppID;
  const byUserId        = msg.ByUser;
  const planId          = msg.PlanID;
  const productIds      = msg.ProductIDs || [];

  if (!accessRequestId) throw new Error("Webhook payload missing Message.ID");
  if (!appId)           throw new Error("Webhook payload missing Message.AppID");

  console.log(`[provisioner] access_request_id=${accessRequestId} app_id=${appId} plan_id=${planId} product_ids=${productIds}`);

  // ── Step 2: Fetch access request ──────────────────────────────────────────
  console.log(`[provisioner] Step 2 — Fetching access request ${accessRequestId}`);
  const accessRequest = await getAccessRequest(accessRequestId);
  console.log("[provisioner] Access request:", accessRequest);

  // ── Step 3: Fetch app record ───────────────────────────────────────────────
  console.log(`[provisioner] Step 3 — Fetching app ${appId}`);
  const app = await getApp(appId);
  console.log("[provisioner] App:", app);

  const appName = app.Name || app.name || `App ${appId}`;

  // ── Step 3b: Enrich with plan, products, user in parallel ─────────────────
  console.log(`[provisioner] Step 3b — Fetching plan, products, user in parallel`);
  const [plan, products, user] = await Promise.all([
    planId    ? getPlan(planId).catch(e => { console.warn(`[provisioner] Could not fetch plan ${planId}:`, e.message); return null; }) : Promise.resolve(null),
    productIds.length ? getProducts(productIds).catch(e => { console.warn(`[provisioner] Could not fetch products:`, e.message); return []; }) : Promise.resolve([]),
    byUserId  ? getUser(byUserId).catch(e => { console.warn(`[provisioner] Could not fetch user ${byUserId}:`, e.message); return null; }) : Promise.resolve(null),
  ]);

  console.log("[provisioner] Plan    :", plan);
  console.log("[provisioner] Products:", products);
  console.log("[provisioner] User    :", user);


  // ── Guard: skip if already provisioned ────────────────────────────────────
  const expectedAlias = `auth0-credentials-${accessRequestId}`;
  const existingCreds = await getCustomCredentials(appId);
  const alreadyDone = Array.isArray(existingCreds) &&
    existingCreds.some((c) => c.Alias === expectedAlias);

  if (alreadyDone) {
    console.log(`[provisioner] ⚠️  Already provisioned for access request ${accessRequestId}, skipping.`);
    return { accessRequestId, appId, appName, status: "already_provisioned" };
  }

  // ── Step 4: Create Auth0 client ────────────────────────────────────────────
  console.log(`[provisioner] Step 4 — Creating Auth0 client for "${appName}"`);
  const auth0Response = await createAuth0Client(appId, appName);
  const { client_id: clientId, client_secret: clientSecret } = auth0Response;

  if (!clientId || !clientSecret) {
    throw new Error(`Auth0 did not return client_id/client_secret: ${JSON.stringify(auth0Response)}`);
  }
  console.log(`[provisioner] Auth0 client created — client_id: ${clientId}`);

  // ── Step 4b: Create client-grant ──────────────────────────────────────────
  console.log(`[provisioner] Step 4b — Creating client-grant for ${clientId}`);
  const grant = await createClientGrant(clientId);
  console.log(`[provisioner] Client-grant created — id: ${grant.id}`);

  // ── Step 5: Inject enriched credentials into EDP ──────────────────────────
  console.log(`[provisioner] Step 5 — Injecting credentials into EDP app ${appId}`);

  const resolvedProductIds = products.length
    ? products.map((p) => p.ID || p.id)
    : (productIds.length ? productIds : null);

  const credentialRecord = await injectCustomCredentials(
    appId,
    accessRequestId,
    clientId,
    clientSecret,
    {
      planId:               plan ? (plan.ID || plan.id || planId) : planId || 0,
      productIds:           resolvedProductIds,
      providerId:           null,
      authTokenType:        null,
      authenticationMethod: null,
      clientTypeId:         0,
      keyId:                null,
    }
  );

  console.log("[provisioner] Credential record:", credentialRecord);



  // ── Done ──────────────────────────────────────────────────────────────────
  const summary = {
    accessRequestId,
    appId,
    appName,
    planId:        plan ? (plan.ID || plan.id) : planId,
    planName:      plan ? (plan.Name || plan.name) : null,
    productIds:    resolvedProductIds,
    productNames:  products.map((p) => p.Name || p.name),
    userEmail:     user ? (user.Email || user.email) : null,
    auth0ClientId: clientId,
    auth0GrantId:  grant.id,
    edpCredentialId: credentialRecord.ID || credentialRecord.id,
    status: "provisioned", // Tyk EDP auto-approves on credential injection
  };

  console.log("[provisioner] ✅ Provisioning complete:", summary);
  return summary;
}

module.exports = { provisionAccessRequest };