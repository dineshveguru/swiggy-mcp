// swiggy-auth.js
import http from "node:http";
import crypto from "node:crypto";
import open from "open";

const BASE = "https://mcp.swiggy.com";
const REDIRECT_PORT = 8765;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

// --- PKCE helpers ---
function base64url(buf) {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function makePkcePair() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(
    crypto.createHash("sha256").update(verifier).digest(),
  );
  return { verifier, challenge };
}

// --- 1. Discover authorization server metadata (RFC 8414) ---
async function discoverMetadata() {
  const res = await fetch(`${BASE}/.well-known/oauth-authorization-server`);
  if (!res.ok) throw new Error(`Metadata discovery failed: ${res.status}`);
  return res.json();
  // Expect: authorization_endpoint, token_endpoint, registration_endpoint
}

// --- 2. Dynamic Client Registration (RFC 7591) ---
async function registerClient(metadata) {
  const registrationEndpoint =
    metadata.registration_endpoint ?? `${BASE}/register`;

  const res = await fetch(registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "swiggy-mcp-explorer",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none", // public client, PKCE-only
    }),
  });

  if (!res.ok) throw new Error(`DCR failed: ${res.status} ${await res.text()}`);
  return res.json(); // { client_id, ... }
}

// --- 3. Authorize (opens browser, waits for redirect) ---
function authorize(metadata, clientId, challenge, state) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, REDIRECT_URI);
      if (url.pathname !== "/callback") return;

      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");

      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<h2>Authenticated. You can close this tab.</h2>");
      server.close();

      if (returnedState !== state) return reject(new Error("state mismatch"));
      if (!code) return reject(new Error("no code returned"));
      resolve(code);
    });

    server.listen(REDIRECT_PORT, async () => {
      const authUrl = new URL(metadata.authorization_endpoint);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("scope", "mcp:tools mcp:resources mcp:prompts");

      console.log(`Opening browser for phone + OTP login:\n${authUrl}`);
      await open(authUrl.toString());
    });
  });
}

// --- 4. Exchange code for access token ---
async function exchangeToken(metadata, clientId, code, verifier) {
  const res = await fetch(metadata.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
    }),
  });

  if (!res.ok)
    throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  return res.json(); // { access_token, expires_in, scope }
}

// --- Full flow: returns a usable access token ---
export async function getAccessToken() {
  const metadata = await discoverMetadata();
  const { client_id } = await registerClient(metadata);
  const { verifier, challenge } = makePkcePair();
  const state = base64url(crypto.randomBytes(16));

  const code = await authorize(metadata, client_id, challenge, state);
  const token = await exchangeToken(metadata, client_id, code, verifier);

  console.log(`Got access token (expires in ${token.expires_in}s)`);
  return token.access_token;
}
