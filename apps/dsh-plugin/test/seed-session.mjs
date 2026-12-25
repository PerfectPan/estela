// Writes started dsh v4 zstd sessions into a temporary DSH_HOME for smoke tests, worker tests, and screenshots.
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { basename, dirname, join } from "node:path";
import { zstdCompressSync } from "node:zlib";

const SURF = new Set(["system/message", "developer/message", "user/message", "assistant/message", "tool/result"]);
const MODEL = { kind: "model", provider: "test", model: "test-model" };
const HDR_CFG = { config: { provider: "test", model: "test-model" }, tools: [{ name: "read" }] };
const TAIL = "DSH8_LONGEST_OUTPUT_TAIL_MARKER";
const W = "alpha build cache delta error field graph index json kernel lane model node offset parse query range".split(
  " "
);
const CORPUS = (() => {
  let [s, o] = [19, ""];
  while (o.length < 128 * 1024) {
    s = (s * 1103515245 + 12345) % 2147483648;
    o += `${W[s % W.length]}${s % 89 === 0 ? "\n" : " "}`;
  }
  return o;
})();

const sample = (len, salt) => {
  let [o, i] = ["", (salt * 7919) % CORPUS.length];
  while (o.length < len) {
    o += CORPUS.slice(i, i + len - o.length);
    i = 0;
  }
  return o;
};
const toBuf = (recs) => Buffer.from(`${recs.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
const zstd = (recs) => zstdCompressSync(toBuf(recs));
const txt = (text) => [{ type: "text", text }];
const hdr = (id, createdAt, cwd) => {
  const meta = { isSeeded: false, delegationDepth: 0, agentPreset: "standard" };
  return { type: "session", version: 4, id, createdAt, cwd, ...meta };
};
const sMsg = (turn, id, text) => {
  const message = { id, role: "system", source: { kind: "system-prompt" }, content: txt(text) };
  return { turn, step: 1, message };
};
const tMsg = (turn, id, callId, text) => {
  const base = { id, role: "tool", source: { kind: "tool", callId }, toolCallId: callId };
  return { turn, step: 1, message: { ...base, content: txt(text), isError: false } };
};
const usageOf = (i, o) => ({ inputTokens: i, outputTokens: o, totalTokens: i + o });

function emitTurn(emit, turn, uId, uText, aId, content, usage, head, tools = []) {
  emit("turn/start", { turn });
  emit("step/start", { turn, step: 1 });
  if (head) {
    emit("system/message", sMsg(turn, head[0], "You are helpful."));
    emit("request/header", { header: HDR_CFG, reason: head[1] });
  }
  emit("user/message", { role: "user", content: txt(uText), source: { kind: "user" }, id: uId });
  emit("assistant/message", {
    turn,
    step: 1,
    stream: [],
    usage,
    message: { role: "assistant", content, source: MODEL, id: aId }
  });
  for (const [callId, args, resId, text] of tools) {
    emit("tool/call", { turn, step: 1, callId, name: "read", arguments: args });
    emit("tool/result", tMsg(turn, resId, callId, text));
  }
  emit("step/end", { turn, step: 1 });
  emit("turn/end", { turn, reason: { kind: "completed" } });
}

// Appends numbered entries to `events`; a second system prompt replaces the first, as dsh's writer does.
function mkEmit(events, now, startSeq = -1) {
  let [seq, sysSeq] = [startSeq, -1];
  const emit = (type, data) => {
    const entry = { type, seq: ++seq, time: now + seq, data };
    if (SURF.has(type)) {
      const rep = { op: "replace", startSeq: sysSeq, endSeq: sysSeq };
      entry.surfaceOp = type === "system/message" && sysSeq >= 0 ? rep : "append";
      sysSeq = type === "system/message" ? seq : sysSeq;
    }
    events.push(entry);
  };
  return [emit, () => seq];
}

function mkInit(emit, sysText) {
  emit("permission/preset", { preset: "workspace-write" });
  emit("sandbox/mode", { mode: "workspace-write" });
  emit("approval/policy", { policy: "ask" });
  if (sysText) {
    emit("system/message", sMsg(1, "sys-0", sysText));
    emit("request/header", { header: HDR_CFG, reason: "initial" });
  }
}

/** Matches pinned `@deepseek-ai/dsh-session-persistence-jsonl`'s `projectKey(cwd)` encoding. */
function encodeWorkspaceDir(cwd) {
  if (!cwd) {
    throw new Error("cannot encode an empty project path");
  }
  const hex = (c) => `~${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
  const readable = cwd.replace(/[/\\:]+/g, "-").replace(/[^A-Za-z0-9._-]/g, hex);
  return `--${(readable.replace(/^-+/, "") || "root").slice(0, 251)}--`;
}

function registerSession(home, header, cwd, cache) {
  const wsPath = join(home, "storages/workspace.json");
  fs.mkdirSync(dirname(wsPath), { recursive: true });
  const iso = new Date(header.createdAt).toISOString();
  const global = { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] };
  const blank = { unit: { name: "workspace", version: 2 }, global, tables: { workspaces: {} } };
  const store = fs.existsSync(wsPath) ? JSON.parse(fs.readFileSync(wsPath, "utf8")) : blank;
  let ws = Object.values(store.tables.workspaces).find((e) => e.path === cwd);
  if (!ws) {
    const wsId = randomUUID();
    ws = { path: cwd, title: basename(cwd) || "workspace", sessionIds: [], createdAt: iso, updatedAt: iso };
    store.tables.workspaces[wsId] = ws;
    store.global.workspaceIds.push(wsId);
    store.global.defaultWorkspaceId ??= wsId;
    store.global.initialized = true;
  }
  if (!ws.sessionIds.includes(header.id)) {
    ws.sessionIds.push(header.id);
    ws.updatedAt = iso;
  }
  fs.writeFileSync(wsPath, `${JSON.stringify(store, null, 2)}\n`);
  if (!cache) {
    return;
  }
  const p = join(home, "storages/session_projcache/sessions", `${header.id}.json`);
  fs.mkdirSync(dirname(p), { recursive: true });
  const [seq, title, lastPromptAt] = cache;
  const meta = { ver: 1, seq, val: { blank: false, lastPromptAt } };
  const rows = { sessionListMetadata: meta, ...(title ? { title: { ver: 1, seq, val: title } } : {}) };
  const { version: formatVersion, createdAt } = header;
  const identity = { formatVersion, createdAt, cwd, isSeeded: Boolean(header.isSeeded), inheritedEventCount: 0 };
  fs.writeFileSync(p, `${JSON.stringify({ version: 7, record: { identity, rows } }, null, 2)}\n`);
}

function prepareDir(home, rawCwd, id) {
  fs.mkdirSync(rawCwd, { recursive: true });
  const cwd = fs.realpathSync(rawCwd);
  const sessionDir = join(home, "sessions", encodeWorkspaceDir(cwd), id);
  fs.mkdirSync(sessionDir, { recursive: true });
  return { cwd, sessionDir, logPath: join(sessionDir, "session.v4.jsonl.zstd") };
}

function seedFromFixture({ home, rawCwd, fixturePath, title }) {
  const [first, ...rest] = fs.readFileSync(fixturePath, "utf8").split("\n").filter(Boolean);
  const raw = first ? JSON.parse(first) : undefined;
  if (!raw || raw.type !== "session") {
    throw new Error(`fixture ${fixturePath} must start with a dsh session header`);
  }
  const id = `session-${randomUUID()}`;
  const { cwd, sessionDir, logPath } = prepareDir(home, rawCwd, id);
  const from = typeof raw.cwd === "string" && raw.cwd ? JSON.stringify(raw.cwd).slice(1, -1) : undefined;
  const to = JSON.stringify(cwd).slice(1, -1);
  let rawMax = typeof raw.createdAt === "number" ? raw.createdAt : Date.now();
  const events = rest.map((l) => {
    const ev = JSON.parse(from ? l.replaceAll(from, to) : l);
    if (title !== undefined && ev.type === "session/title" && ev.data) {
      ev.data.title = title;
    }
    rawMax = typeof ev.time === "number" && ev.time > rawMax ? ev.time : rawMax;
    return ev;
  });
  const delta = Date.now() - 180_000 - rawMax;
  const shift = (o, k) => typeof o?.[k] === "number" && (o[k] += delta);
  let [lastSeq, lastTurn, titleText, lastPromptAt] = [-1, 0, title, null];
  for (const ev of events) {
    shift(ev, "time");
    for (const s of ev.type === "assistant/message" && Array.isArray(ev.data?.stream) ? ev.data.stream : []) {
      shift(s, "time");
      shift(s, "time0");
    }
    lastSeq = typeof ev.seq === "number" ? Math.max(lastSeq, ev.seq) : lastSeq;
    lastTurn = typeof ev.data?.turn === "number" ? Math.max(lastTurn, ev.data.turn) : lastTurn;
    titleText = ev.type === "session/title" && typeof ev.data?.title === "string" ? ev.data.title : titleText;
    if (ev.type === "user/message" && ev.data?.source?.kind === "user" && typeof ev.time === "number") {
      lastPromptAt = ev.time;
    }
  }
  const createdAt = (typeof raw.createdAt === "number" ? raw.createdAt : rawMax) + delta;
  const header = { ...raw, id, cwd, createdAt };
  fs.writeFileSync(logPath, Buffer.concat([zstd([header]), zstd(events)]));
  registerSession(home, header, cwd, [lastSeq, titleText, lastPromptAt]);
  return { id, logPath, sessionDir, eventCount: events.length, lastSeq, lastTurn };
}

export function seedSession({ home, cwd: rawCwd, title, userText, repeats = 1, fixturePath }) {
  if (fixturePath !== undefined) {
    return seedFromFixture({ home, rawCwd, fixturePath, title });
  }
  const [now, id, events] = [Date.now(), `session-${randomUUID()}`, []];
  const { cwd, logPath } = prepareDir(home, rawCwd, id);
  let turn = 0;
  const [emit, lastSeq] = mkEmit(events, now);
  mkInit(emit);
  for (let c = 0; c < repeats; c += 1) {
    const [cid, args] = [`call-1-c${c}`, '{"path":"/u/me/a"}'];
    const uText = userText !== undefined && (c === 0 || c === repeats - 1) ? userText : "hello";
    const tc = { type: "tool-call", id: cid, name: "read", arguments: args };
    const parts = [{ type: "reasoning", text: "think" }, { type: "text", text: "hi" }, tc];
    const head = [`sys-c${c}`, c === 0 ? "initial" : "series"];
    emitTurn(emit, ++turn, `u1-c${c}`, uText, `m1-c${c}`, parts, usageOf(10, 5), head, [[cid, args, `tr-${c}`, "ok"]]);
    emitTurn(emit, ++turn, `u2-c${c}`, "again", `m2-c${c}`, txt("done"), usageOf(3, 2));
  }
  emit("session/title", { title: title ?? "Estela smoke session", messageSeqs: [], source: { kind: "user" } });
  const header = hdr(id, now, cwd);
  fs.writeFileSync(logPath, Buffer.concat([zstd([header]), zstd(events)]));
  registerSession(home, header, cwd);
  return { id, logPath, lastSeq: lastSeq(), lastTurn: turn };
}

export function seedLargeSession({ home, cwd: rawCwd, targetBytes, title = "Estela large budget smoke" }) {
  if (!(targetBytes > 0)) {
    throw new Error(`invalid seedLargeSession targetBytes=${targetBytes}`);
  }
  const [now, id] = [Date.now() - 120_000, `session-${randomUUID()}`];
  const { cwd, logPath } = prepareDir(home, rawCwd, id);
  const header = hdr(id, now, cwd);
  let [bytes, turn, lastPromptAt] = [0, 0, now];
  const longest = { callId: "call-t1-0", length: 65_536, tailMarker: TAIL };
  const fd = fs.openSync(logPath, "w");
  let batch = [];
  const [emit, lastSeq] = mkEmit(batch, now);
  try {
    const flush = (recs) => {
      if (recs.length > 0) {
        const buf = toBuf(recs);
        bytes += buf.byteLength;
        fs.writeSync(fd, zstdCompressSync(buf));
      }
    };
    flush([header]);
    mkInit(emit, "You are a helpful coding assistant.");
    do {
      turn += 1;
      lastPromptAt = now + lastSeq() + 2;
      const tools = [0, 1, 2].map((s) => {
        const [cid, isMax] = [`call-t${turn}-${s}`, turn === 1 && s === 0];
        const len = isMax ? longest.length : 8_192;
        const text = isMax ? `${sample(len - TAIL.length - 1, turn * 31 + s)}\n${TAIL}` : sample(len, turn * 31 + s);
        return [cid, JSON.stringify({ path: `/u/me/work/file-${turn}-${s}.log` }), `tr-lg-${turn}-${s}`, text];
      });
      const tcs = tools.map(([cid, args]) => ({ type: "tool-call", id: cid, name: "read", arguments: args }));
      const parts = [{ type: "text", text: `Reading batch ${turn} outputs.` }, ...tcs];
      const [uId, uTxt, aId, u] = [
        `u-lg-${turn}`,
        `Inspect batch ${turn} of large dsh log`,
        `m-lg-${turn}`,
        usageOf(1000 + turn * 20, 120)
      ];
      emitTurn(emit, turn, uId, uTxt, aId, parts, u, null, tools);
      if (turn % 32 === 0) {
        flush(batch);
        batch.length = 0;
      }
    } while (bytes < targetBytes);
    emit("session/title", { title, messageSeqs: [], source: { kind: "user" } });
    flush(batch);
  } finally {
    fs.closeSync(fd);
  }
  registerSession(home, header, cwd, [lastSeq(), title, lastPromptAt]);
  return { id, logPath, longest, lastSeq: lastSeq(), lastTurn: turn };
}

export function appendTurnFrame(logPath, { startSeq, turn, userText }) {
  const [now, frame] = [Date.now(), []];
  emitTurn(
    mkEmit(frame, now, startSeq - 1)[0],
    turn,
    `u-appended-${turn}`,
    userText,
    `m-appended-${turn}`,
    txt("appended reply"),
    usageOf(12, 4)
  );
  fs.appendFileSync(logPath, zstd(frame));
}
