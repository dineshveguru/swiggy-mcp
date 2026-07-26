// src/memory.js
// Per-session conversation memory.
//
// The OpenAI Agents JS SDK gives us `result.history` after each run — a
// replay-ready array of AgentInputItem objects that contains BOTH the input
// we sent AND every newly generated item (assistant messages, tool calls,
// tool outputs, handoffs, etc.). To make the bot multi-turn we just:
//
//   1. Keep a thread[] per sessionId.
//   2. On each user message, run(agent, [...thread, {role:'user', content}]).
//   3. Replace thread with result.history.
//
// This module abstracts step 1. Storage is in-memory (Map) with optional
// JSON-file persistence so sessions survive server restarts — swap in Redis
// or a DB later if you want.

import fs from "node:fs/promises";
import path from "node:path";

const PERSIST_PATH = path.resolve(
  process.env.SESSION_STORE_PATH || ".sessions.json",
);
const PERSIST = process.env.SESSION_PERSIST !== "false"; // on by default
const MAX_ITEMS_PER_THREAD = Number(process.env.MAX_ITEMS_PER_THREAD || 200);

export class SessionStore {
  constructor() {
    /** @type {Map<string, Array<any>>} */
    this.threads = new Map();
    this._writeQueued = false;
  }

  async load() {
    if (!PERSIST) return;
    try {
      const raw = await fs.readFile(PERSIST_PATH, "utf8");
      const data = JSON.parse(raw);
      for (const [sid, thread] of Object.entries(data)) {
        if (Array.isArray(thread)) this.threads.set(sid, thread);
      }
      console.log(
        `[memory] Loaded ${this.threads.size} session(s) from ${PERSIST_PATH}`,
      );
    } catch (err) {
      if (err.code !== "ENOENT") {
        console.warn("[memory] Failed to load session store:", err.message);
      }
    }
  }

  get(sessionId) {
    return this.threads.get(sessionId) ?? [];
  }

  /**
   * Replace the entire thread for a session (call with result.history after
   * each run).
   */
  set(sessionId, thread) {
    // Simple sliding-window truncation to keep prompts bounded.
    // For a smarter strategy, replace with a summarization step.
    const trimmed =
      thread.length > MAX_ITEMS_PER_THREAD
        ? thread.slice(thread.length - MAX_ITEMS_PER_THREAD)
        : thread;
    this.threads.set(sessionId, trimmed);
    this._queueWrite();
  }

  reset(sessionId) {
    this.threads.delete(sessionId);
    this._queueWrite();
  }

  list() {
    return Array.from(this.threads.keys());
  }

  _queueWrite() {
    if (!PERSIST || this._writeQueued) return;
    this._writeQueued = true;
    // Debounce: batch writes within the same tick.
    setImmediate(async () => {
      this._writeQueued = false;
      try {
        const obj = Object.fromEntries(this.threads.entries());
        await fs.writeFile(PERSIST_PATH, JSON.stringify(obj, null, 2), "utf8");
      } catch (err) {
        console.warn("[memory] Failed to persist sessions:", err.message);
      }
    });
  }
}
