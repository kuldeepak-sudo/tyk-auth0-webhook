# Tyk EDP → Auth0 Provisioning Webhook

A lightweight Node.js server that does two things in a single process:

1. **Provisioning webhook** — automatically creates Auth0 M2M clients when a new access request is raised in the Tyk Enterprise Developer Portal (EDP), then injects the credentials back into the EDP app record.
2. **DCR stub** — simulates an OpenID Connect Dynamic Client Registration server so Tyk EDP can discover and call `/register` during the approval flow, without needing a real OIDC provider.

---

## How It Works

```
Tyk EDP (access request created)
        │
        ├─ GET  /.well-known/openid-configuration  ──▶  DCR Stub (index.js)
        ├─ POST /register                          ──▶  DCR Stub (index.js)
        │                                               (returns stub client_id/secret)
        │
        └─ POST /webhook/access-request            ──▶  Webhook Handler (index.js)
                                                              │
                                                              ▼
                                                     Provisioner (provisioner.js)
                                                       ├── Fetch access request, app,
                                                       │   plan, products, user    ← EDP API
                                                       ├── Guard: skip if already provisioned
                                                       ├── Create Auth0 M2M client ← Auth0 Management API
                                                       ├── Create Auth0 client-grant
                                                       └── Inject real credentials  ← EDP API
```

> The DCR stub satisfies EDP's requirement for an OIDC discovery + registration endpoint. The *real* credentials (from Auth0) are injected directly via the EDP custom credentials API — the stub credentials returned from `/register` are intentionally discarded by EDP.

---

## Prerequisites

- Node.js 18+
- An Auth0 tenant with a Machine-to-Machine app that has the **Auth0 Management API** audience authorized
- A running Tyk EDP instance with a portal API token

---

## Setup

### 1. Clone and install

```bash
git clone <your-repo-url>
cd tyk-auth0-webhook
npm install
```

### 2. Configure environment variables

Copy the example file and fill in your values:

```bash
cp env.example .env
```

| Variable | Description |
|---|---|
| `EDP_BASE_URL` | Base URL of your Tyk EDP instance (e.g. `http://localhost:3100`) |
| `EDP_AUTHORIZATION` | Authorization header value for EDP portal API requests |
| `AUTH0_BASE_URL` | Your Auth0 tenant URL (e.g. `https://your-tenant.us.auth0.com`) |
| `AUTH0_API_AUDIENCE` | Auth0 Management API audience (e.g. `https://your-tenant.us.auth0.com/api/v2/`) |
| `AUTH0_M2M_CLIENT_ID` | Client ID of your Auth0 M2M app used to call the Management API |
| `AUTH0_M2M_CLIENT_SECRET` | Client secret of your Auth0 M2M app |
| `PORT` | Port to listen on (default: `4000`) |
| `DCR_HOST` | Hostname embedded in DCR well-known URLs (default: `host.docker.internal`) |

> **Note:** `AUTH0_M2M_CLIENT_ID` / `AUTH0_M2M_CLIENT_SECRET` are the credentials of the M2M app you use to *manage* Auth0 — not the credentials being provisioned for end users.

> **`DCR_HOST`:** Use `host.docker.internal` when EDP runs in Docker and this server runs on the host machine. Use `localhost` (or your server's IP/hostname) when both run outside Docker. This value is what gets advertised in the `/.well-known/openid-configuration` response, so EDP must be able to reach it.

### 3. Auth0 M2M app permissions

The M2M app identified by `AUTH0_M2M_CLIENT_ID` must have the following Management API scopes authorized:

- `read:clients`
- `create:clients`
- `read:client_grants`
- `create:client_grants`
- `update:client_grants`

### 4. Configure the DCR stub in Tyk EDP

In your Tyk EDP provider/IDP settings, point the OpenID Connect discovery URL to:

```
http://<DCR_HOST>:<PORT>/.well-known/openid-configuration
```

EDP will call this to discover the `registration_endpoint` (`/register`), then POST to it during access-request approval. The stub responds with a valid (but disposable) `client_id`/`client_secret` — the real Auth0 credentials are injected separately by the webhook.

### 5. Configure the webhook in Tyk EDP

Point your Tyk EDP webhook to:

```
http://<your-server-host>:<PORT>/webhook/access-request
```

The server also responds on `/webhook` and `/` for convenience. Tyk EDP sends a `HEAD` request to validate the URL before saving — this is handled automatically.

---

## Running

### Development (with file watching)

```bash
npm run dev
```

### Production

```bash
npm start
```

On startup the server validates that all required environment variables are present and exits with a clear error message if any are missing.

---

## Webhook Payload

The server expects the standard Tyk EDP access-request webhook shape:

```json
{
  "Event": "AccessRequestCreated",
  "Message": {
    "ID": 21,
    "AppID": 18,
    "ByUser": 1,
    "PlanID": 5,
    "ProductIDs": [4]
  }
}
```

---

## Endpoints

### Webhook & health

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check — returns `{ status: "ok" }` |
| `HEAD` | `/webhook/access-request` | URL validation for Tyk EDP webhook config |
| `POST` | `/webhook/access-request` | Main webhook handler |
| `POST` | `/webhook` | Alias |
| `POST` | `/` | Alias |

### DCR stub

| Method | Path | Description |
|---|---|---|
| `GET` | `/.well-known/openid-configuration` | OIDC discovery document — advertises `/register` and `/token` endpoints |
| `POST` | `/register` | Dynamic Client Registration — returns stub `client_id`/`client_secret` |
| `POST` | `/token` | Stub token endpoint — returns a dummy bearer token |

---

## Idempotency

The provisioner checks for an existing credential with the alias `auth0-credentials-<accessRequestId>` before doing any work. If it already exists the request is skipped and `{ status: "already_provisioned" }` is returned — safe to replay webhooks.

---

## Project Structure

```
.
├── index.js          # Express server — webhook handler + DCR stub routes
├── provisioner.js    # Orchestrates the full provisioning flow
├── auth0Client.js    # Auth0 Management API helpers (token caching, client creation)
├── edpClient.js      # Tyk EDP portal API helpers
├── package.json
├── env.example       # Environment variable template
└── .gitignore
```

> `dcr-stub.js` has been removed — its routes now live in `index.js`.

---

## Security Notes

- Never commit your `.env` file. Add it to `.gitignore` (see below).
- Rotate `AUTH0_M2M_CLIENT_SECRET` and `EDP_AUTHORIZATION` regularly.
- Consider adding a shared webhook secret and validating a signature header in `index.js` before processing payloads in production.
