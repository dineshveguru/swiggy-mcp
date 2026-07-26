// src/agent.js
// Builds the Swiggy assistant agent + a Runner configured to talk to Gemini
// via the OpenAI-compatible endpoint. OAuth against Swiggy MCP happens once
// on boot (opens a browser tab). The returned agent/runner is reused across
// all chat sessions; per-conversation memory is held elsewhere as a thread.

import OpenAI from "openai";
import {
  Agent,
  MCPServerStreamableHttp,
  OpenAIProvider,
  Runner,
  setDefaultOpenAIClient,
  setOpenAIAPI,
  setTracingDisabled,
} from "@openai/agents";

import { getAccessToken } from "./swiggy-auth.js";

const GEMINI_BASE_URL =
  process.env.GEMINI_BASE_URL ||
  "https://generativelanguage.googleapis.com/v1beta/openai/";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";

export async function buildSwiggyAgent() {
  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Missing GOOGLE_API_KEY (or GEMINI_API_KEY) in environment. See .env.example.",
    );
  }

  console.log("[agent] Starting Swiggy OAuth flow...");
  const accessToken = await getAccessToken();

  const openaiClient = new OpenAI({
    apiKey,
    baseURL: GEMINI_BASE_URL,
  });
  setDefaultOpenAIClient(openaiClient);
  setOpenAIAPI("chat_completions");
  setTracingDisabled(true);

  const modelProvider = new OpenAIProvider({ openAIClient: openaiClient });

  const swiggyFood = new MCPServerStreamableHttp({
    name: "swiggy-food",
    url: "https://mcp.swiggy.com/food",
    requestInit: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
  await swiggyFood.connect();
  console.log("[agent] Connected to Swiggy Food MCP.");

  const agent = new Agent({
    name: "swiggy-assistant",
    instructions: [
      "You are a friendly Swiggy assistant.",
      "You help the user discover restaurants, browse menus, and order food",
      "using Swiggy's MCP tools.",
      "Remember details the user shared earlier in the conversation",
      "(e.g. their location, cuisine preferences, dietary restrictions).",
      "Be concise. Ask clarifying questions only when necessary.",
    ].join(" "),
    model: GEMINI_MODEL,
    mcpServers: [swiggyFood],
  });

  const runner = new Runner({ modelProvider });

  const cleanup = async () => {
    try {
      await swiggyFood.close();
    } catch (err) {
      console.error("[agent] Error during MCP close:", err);
    }
  };

  return { agent, runner, cleanup };
}
