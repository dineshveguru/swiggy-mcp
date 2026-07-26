// src/server.js
// Express server exposing a multi-turn chat endpoint over the Swiggy agent.
//
// Endpoints:
//   GET  /            -> serves public/index.html (the chat UI)
//   POST /api/chat    -> { sessionId, message } -> { reply, sessionId }
//   POST /api/reset   -> { sessionId } -> { ok: true }
//   GET  /api/history -> ?sessionId=... -> { messages: [{role, content}] }
//
// Concurrency: we serialize runs per-sessionId so a user can't race against
// their own previous turn (which would corrupt the thread). Different
// sessions run in parallel.

import express from "express";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildSwiggyAgent } from "./agent.js";
import { SessionStore } from "./memory.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

async function main() {
  const store = new SessionStore();
  await store.load();

  const { agent, runner, cleanup } = await buildSwiggyAgent();

  // Per-session serialization: map<sessionId, Promise>
  const inflight = new Map();

  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(express.static(path.resolve(__dirname, "..", "public")));

  app.post("/api/chat", async (req, res) => {
    const { sessionId, message } = req.body ?? {};
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "sessionId is required" });
    }
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "message is required" });
    }

    // Serialize per session.
    const prev = inflight.get(sessionId) ?? Promise.resolve();
    const next = prev.then(async () => {
      const thread = store.get(sessionId);
      const input = thread.concat({ role: "user", content: message });

      const result = await runner.run(agent, input, { maxTurns: 15 });

      // result.history contains input + all newly generated items — this is
      // what makes the bot multi-turn. We simply store it as the new thread.
      store.set(sessionId, result.history);

      return result.finalOutput ?? "";
    });
    inflight.set(sessionId, next.catch(() => {})); // don't propagate rejection

    try {
      const reply = await next;
      res.json({ reply, sessionId });
    } catch (err) {
      console.error("[server] chat error:", err);
      res
        .status(500)
        .json({ error: "agent run failed", detail: String(err?.message ?? err) });
    }
  });

  app.post("/api/reset", (req, res) => {
    const { sessionId } = req.body ?? {};
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "sessionId is required" });
    }
    store.reset(sessionId);
    res.json({ ok: true });
  });

  app.get("/api/history", (req, res) => {
    const sessionId = String(req.query.sessionId ?? "");
    if (!sessionId) return res.status(400).json({ error: "sessionId required" });
    const thread = store.get(sessionId);
    // Return only the user-visible message items.
    const messages = thread
      .filter((item) => {
        // Keep top-level user + assistant messages; skip tool call plumbing.
        if (item.role === "user") return true;
        if (item.role === "assistant" || item.type === "message") return true;
        return false;
      })
      .map((item) => {
        const role = item.role || "assistant";
        const content = extractText(item);
        return { role, content };
      })
      .filter((m) => m.content);
    res.json({ messages });
  });

  const server = app.listen(PORT, () => {
    console.log(`[server] Listening on http://localhost:${PORT}`);
    console.log(`[server] Open http://localhost:${PORT} in your browser.`);
  });

  const shutdown = async (signal) => {
    console.log(`\n[server] ${signal} received. Shutting down...`);
    server.close();
    await cleanup();
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

// Best-effort extraction of user-visible text from an AgentInputItem.
function extractText(item) {
  if (typeof item.content === "string") return item.content;
  if (Array.isArray(item.content)) {
    return item.content
      .map((p) => {
        if (typeof p === "string") return p;
        if (p && typeof p === "object") {
          return p.text || p.content || "";
        }
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}

main().catch((err) => {
  console.error("[server] Fatal:", err);
  process.exit(1);
});
