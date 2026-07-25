import http from "node:http";
import crypto from "node:crypto";
import open from "open";
import { Client } from "@modelcontextprotocol/sdk/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  Agent,
  run,
  MCPServerStreamableHttp,
  setDefaultOpenAIClient,
  setOpenAIAPI,
  setTracingDisabled,
  OpenAIProvider,
  Runner,
} from "@openai/agents";

import OpenAI from "openai";

const BASE = "https://mcp.swiggy.com";
const REDIRECT_PORT = 8765;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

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

async function discoverMetadata() {
  const res = await fetch(`${BASE}/.well-known/oauth-authorization-server`);
  if (!res.ok) throw new Error(`Metadata discovery failed ${res.status}`);
  return res.json();
}

async function registerClient(metadata) {
  const registrationEndpoint =
    metadata.registration_endpoint ?? `${BASE}/register`;

  const res = await fetch(registrationEndpoint, {
    method: "POST",
    headers: {
      "Content-type": "application/json",
    },
    body: JSON.stringify({
      client_name: "dinesh-swiggy-test",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });

  if (!res.ok) throw new Error(`DCR Failed: ${res.status} ${await res.text()}`);
  return res.json();
}

function authorize(metadata, clientId, challenge, state) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      console.log(`url: ${req.url}`);
      const url = new URL(req.url, REDIRECT_URI);
      if (url.pathname !== "/callback") return;
      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<h1>Close cheyy beyy!</h1>");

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

      console.log(`opening browser for phone + otp login ${authUrl}`);
      await open(authUrl.toString());
    });
  });
}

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
    return new Error(
      `Token exchange failed: ${res.status} ${await res.text()}`,
    );

  return res.json();
}

const metadata = await discoverMetadata();

const res = await registerClient(metadata);

const { verifier, challenge } = makePkcePair();
const state = base64url(crypto.randomBytes(16));

const code = await authorize(metadata, res.client_id, challenge, state);

const token = await exchangeToken(metadata, res.client_id, code, verifier);

console.log(token);

// MCP Client

const transport = new StreamableHTTPClientTransport(
  new URL("https://mcp.swiggy.com/food"),
  {
    requestInit: { headers: { Authorization: `Bearer ${token.token}` } },
  },
);

const client = new Client({
  name: "swiggy-mcp-explorer",
  version: "1.0.0",
});

await client.connect(transport);

const { tools } = await client.listTools();
console.log(`\n=== ${"Food"} (${tools.length} tools) ===`);
tools.forEach((t) =>
  console.log(`- ${t.name}: ${t.description?.slice(0, 90)}`),
);

const prompts = await client.listPrompts();

const resources = await client.listResources();

console.log(prompts, resources);

const openaiClient = new OpenAI({
  apiKey: "",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
});

const modelProvider = new OpenAIProvider({
  openAIClient: openaiClient,
});
setDefaultOpenAIClient(openaiClient); // Pass the OpenAI client instance
setOpenAIAPI("chat_completions");
setTracingDisabled(true);

const swiggyFood = new MCPServerStreamableHttp({
  name: "swiggy-food",
  url: "https://mcp.swiggy.com/food",
  requestInit: {
    headers: { Authorization: `Bearer ${token}` },
  },
});
await swiggyFood.connect();

const agent = new Agent({
  name: "swiggy-assistant",
  instructions:
    "You help the user order food and answer questions using Swiggy's tools.",
  model: "gemini-3.5-flash",

  mcpServers: [swiggyFood],
});

const runner = new Runner({ modelProvider });

const result = await runner.run(
  agent,
  "what is the best biriyani restaurants in hyderabad near hafeezpet? Don't ask any follow up questions. Just give me best restaurants!",
);

console.log(result);

await swiggyFood.close();
