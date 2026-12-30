import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { pipeline } from "node:stream";

const MIME = new Map(
  "html:text/html; charset=utf-8|js:application/javascript; charset=utf-8|mjs:application/javascript; charset=utf-8|css:text/css; charset=utf-8|json:application/json; charset=utf-8|txt:text/plain; charset=utf-8|xml:application/xml; charset=utf-8|svg:image/svg+xml|png:image/png|webp:image/webp|woff2:font/woff2|mp4:video/mp4"
    .split("|")
    .map((p) => [`.${p.slice(0, p.indexOf(":"))}`, p.slice(p.indexOf(":") + 1)])
);
const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const assert = (cond, msg) => {
  if (!cond) {
    throw new Error(msg);
  }
};
const tryRun = (fn) => {
  try {
    fn();
  } catch {
    // ignore
  }
};
const isFile = (p) => existsSync(p) && statSync(p).isFile();

function resolveStaticFile(distDir, base, pathname) {
  if (base !== "/" && !pathname.startsWith(base)) {
    return null;
  }
  const cand = path.resolve(distDir, pathname.slice(base.length).replace(/\/+$/, ""));
  if (!cand.startsWith(distDir)) {
    return null;
  }
  if (isFile(cand)) {
    return cand;
  }
  const index = path.join(cand, "index.html");
  return isFile(index) ? index : null;
}

function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) {
    return null;
  }
  const suffix = m[1] === "";
  const start = suffix ? Math.max(size - Number(m[2]), 0) : Number(m[1]);
  const end = suffix || m[2] === "" ? size - 1 : Number(m[2]);
  return start >= size || start > end ? { unsatisfiable: true } : { start, end: Math.min(end, size - 1) };
}

/** Serves `distDir` strictly under `base` with no SPA fallback and `206 Partial Content` range support. */
export function startStaticServer(distDir, base) {
  const [requested, outOfBase] = [[], []];
  let [maxDelay, minDelay] = [0, 0];
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    requested.push(pathname);
    if (base !== "/" && !pathname.startsWith(base)) {
      outOfBase.push(pathname);
      return void res.writeHead(404).end("outside base path");
    }
    const file = resolveStaticFile(distDir, base, pathname);
    if (!file) {
      return void res.writeHead(404).end("not found");
    }
    const ext = path.extname(file);
    if (ext === ".js" && maxDelay > 0) {
      await sleep(minDelay + Math.floor(Math.random() * Math.max(0, maxDelay - minDelay)));
    }
    if (res.destroyed) {
      return;
    }
    const { size } = statSync(file);
    const range = byteRange(req.headers.range, size);
    if (range?.unsatisfiable) {
      return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
    }
    const headers = {
      "content-type": MIME.get(ext) ?? "application/octet-stream",
      "accept-ranges": "bytes",
      "content-length": range ? range.end - range.start + 1 : size,
      ...(range && { "content-range": `bytes ${range.start}-${range.end}/${size}` })
    };
    res.writeHead(range ? 206 : 200, headers);
    pipeline(createReadStream(file, range ?? {}), res, (err) => {
      if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE" && err.code !== "ECONNRESET") {
        console.error(`check-site: serving ${pathname} failed: ${err.message}`);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      assert(addr && typeof addr !== "string", "unexpected server address");
      const setJsDelayMs = (max, min = 0) => void ([maxDelay, minDelay] = [max, min]);
      resolve({ server, origin: `http://127.0.0.1:${addr.port}`, requested, outOfBase, setJsDelayMs });
    });
  });
}

const openWs = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => reject(new Error("timed out opening CDP WebSocket")), 15_000);
    ws.addEventListener("open", () => (clearTimeout(t), resolve(ws)), { once: true });
    ws.addEventListener("error", () => (clearTimeout(t), reject(new Error("failed to open CDP WebSocket"))), {
      once: true
    });
  });

async function stopChrome(child, userDataDir, ...sockets) {
  sockets.forEach((s) => tryRun(() => s?.close()));
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const t = setTimeout(() => (tryRun(() => child.kill("SIGKILL")), resolve()), 1500);
      child.once("exit", () => (clearTimeout(t), resolve()));
    });
  }
  rmSync(userDataDir, { recursive: true, force: true });
}

export function createCdp(ws) {
  let seq = 0;
  const [pending, listeners] = [new Map(), new Map()];
  const rejectAll = (msg) => {
    pending.forEach((e) => (clearTimeout(e.t), e.reject(new Error(msg))));
    pending.clear();
  };
  ws.addEventListener("close", () => rejectAll("CDP WebSocket closed"));
  ws.addEventListener("error", () => rejectAll("CDP WebSocket errored"));
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    const entry = msg.id !== undefined ? pending.get(msg.id) : undefined;
    if (entry) {
      pending.delete(msg.id);
      clearTimeout(entry.t);
      if (msg.error) {
        entry.reject(new Error(msg.error.message));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }
    listeners.get(msg.method)?.forEach((fn) => fn(msg.params));
  });
  return {
    send(method, params = {}, ms = 15_000) {
      if (ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error(`CDP WebSocket not open for ${method}`));
      }
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const fail = () => (pending.delete(id), reject(new Error(`CDP call timed out (${ms}ms): ${method}`)));
        pending.set(id, { resolve, reject, t: setTimeout(fail, ms) });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      const set = listeners.get(method) ?? new Set();
      set.add(fn);
      listeners.set(method, set);
    }
  };
}

export async function launchChrome() {
  const bin = [process.env.CHROME, ...CHROME_PATHS].find((p) => p && existsSync(p));
  assert(bin, "Chrome binary not found; set CHROME to the executable path");
  const userDataDir = mkdtempSync(path.join(tmpdir(), "estela-site-check-"));
  const baseFlags =
    "--headless=new --remote-debugging-port=0 --window-size=1280,800 --no-first-run --no-default-browser-check";
  const linux = process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : [];
  const args = [...baseFlags.split(" "), `--user-data-dir=${userDataDir}`, ...linux, "about:blank"];
  const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
  let [ws, browserWs] = [undefined, undefined];
  try {
    const portFile = path.join(userDataDir, "DevToolsActivePort");
    let [stderr, timer, poll] = ["", undefined, undefined];
    const wsUrl = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out waiting for Chrome DevTools:\n${stderr}`)), 60_000);
      poll = setInterval(() => {
        const [port, bp] = existsSync(portFile) ? readFileSync(portFile, "utf8").split("\n") : [];
        if (port && bp) {
          resolve(`ws://127.0.0.1:${port}${bp}`);
        }
      }, 200);
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (m) {
          resolve(m[1]);
        }
      });
      child.once("exit", (code) => reject(new Error(`Chrome exited (${code}):\n${stderr}`)));
    }).finally(() => (clearTimeout(timer), clearInterval(poll)));
    const baseUrl = wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*$/, "");
    const pageTarget = (await (await fetch(`${baseUrl}/json/list`)).json()).find((t) => t.type === "page");
    assert(pageTarget?.webSocketDebuggerUrl, "missing page target from Chrome DevTools");
    [ws, browserWs] = [await openWs(pageTarget.webSocketDebuggerUrl), await openWs(wsUrl)];
    const [browserCdp, wsBase] = [createCdp(browserWs), baseUrl.replace(/^http/, "ws")];
    const openIsolatedPage = async () => {
      const { browserContextId } = await browserCdp.send("Target.createBrowserContext");
      const dispose = () => browserCdp.send("Target.disposeBrowserContext", { browserContextId });
      try {
        const { targetId } = await browserCdp.send("Target.createTarget", { url: "about:blank", browserContextId });
        const pageWs = await openWs(`${wsBase}/devtools/page/${targetId}`);
        return { cdp: createCdp(pageWs), close: async () => (tryRun(() => pageWs.close()), await dispose()) };
      } catch (error) {
        await dispose();
        throw error;
      }
    };
    return { ws, openIsolatedPage, close: () => stopChrome(child, userDataDir, ws, browserWs) };
  } catch (error) {
    await stopChrome(child, userDataDir, ws, browserWs);
    throw error;
  }
}

export async function enablePageTracking(cdp, { prefix = "", errors, badResponses, onResponse }) {
  await Promise.all(["Page.enable", "Runtime.enable", "Network.enable"].map((m) => cdp.send(m)));
  const tag = prefix ? `${prefix} ` : "";
  cdp.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") {
      errors.push(`${tag}console.error: ${p.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
    }
  });
  cdp.on("Runtime.exceptionThrown", (p) =>
    errors.push(`${tag}exception: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`)
  );
  cdp.on("Network.responseReceived", (p) => onResponse(p.response, badResponses, tag));
}

async function waitFor(fn, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const left = Math.max(1, deadline - Date.now());
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("attempt timed out")), left));
      const res = await Promise.race([fn(), timeout]);
      if (res) {
        return res;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

// React DOM 19.3 private hydration markers; checked with `el` in scope.
const HYDRATION = `(() => { const k = Object.keys(document).find(x => x.startsWith('__reactContainer$')); if (!k) return 'no React root on the document'; if (!document[k]?.stateNode?.current?.child) return 'React root not committed'; return Object.keys(el).some(x => x.startsWith('__reactProps$')) ? true : 'element without React props'; })()`;
const J = JSON.stringify;

export function pageOps(cdp, origin, base) {
  const ev = async (expr) => {
    const res = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? "Runtime.evaluate failed");
    }
    return res.result.value;
  };
  const w = (expr, label, ms = 15_000) => waitFor(() => ev(expr), label, ms);
  const ok = async (expr, msg) => assert(await ev(expr), msg);
  const nav = (rel) => cdp.send("Page.navigate", { url: `${origin}${base}${rel}` });
  const onNewDoc = (source) => cdp.send("Page.addScriptToEvaluateOnNewDocument", { source });
  const click = (sel) => {
    const js = `(() => { const el = [...document.querySelectorAll(${J(sel)})].find(n => n.offsetParent !== null && getComputedStyle(n).visibility !== 'hidden' && !n.closest('[aria-hidden="true"]')); if (!el || (!(el.tagName === 'A' && el.hasAttribute('href')) && ${HYDRATION} !== true)) return false; el.click(); return true; })()`;
    return w(js, `visible ${sel}`);
  };
  const h1 = (text, label, { path: p, ready = false, notPending = true, timeoutMs = 15_000 } = {}) => {
    const conds = [
      ready && `document.readyState === 'complete'`,
      p && `location.pathname === ${J(p)}`,
      notPending && `!document.documentElement.classList.contains('estela-docs-pending')`,
      `document.querySelector('[data-docs] h1')?.textContent?.trim() === ${J(text)}`
    ];
    return w(conds.filter(Boolean).join(" && "), label, timeoutMs);
  };
  const hydrated = async (relPath, id, label, ms = 15_000) => {
    let last = "not read";
    const js = `(() => { if (document.readyState !== 'complete') return 'document still loading'; if (location.pathname !== ${J(`${base}${relPath}`)}) return 'another path: ' + location.pathname; const el = document.getElementById(${J(id)}); return el ? ${HYDRATION} : 'no heading'; })()`;
    try {
      await waitFor(() => ev(js).then((r) => (r !== true ? ((last = String(r)), false) : true)), label, ms);
    } catch (error) {
      throw new Error(`${error.message} (last state: ${last})`, { cause: error });
    }
  };
  const inView = (id, label, ms = 5_000) => {
    const js = `(() => { const el = document.getElementById(${J(id)}); if (!el) return false; const t = el.getBoundingClientRect().top; return window.scrollY > 0 && t >= 0 && t < window.innerHeight; })()`;
    return w(js, `${label} heading #${id} inside viewport`, ms);
  };
  const scrollAway = async (maxY, label, ms = 15_000) => {
    const read = () => ev(`({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight })`);
    const first = await read();
    const targetY = Math.min(maxY, first.max);
    let [scrolls, stable, last] = [0, 0, first];
    const jump = async () => (
      await ev(`window.scrollTo({ left: 0, top: ${targetY}, behavior: 'instant' })`),
      (scrolls += 1)
    );
    await jump();
    try {
      const check = async () => {
        last = await read();
        stable = Math.abs(last.y - targetY) <= 2 ? stable + 1 : 0;
        if (!stable) {
          await jump();
        }
        return stable >= 3;
      };
      await waitFor(check, label, ms);
    } catch (error) {
      const detail = `last scrollY ${Math.round(last.y)} of max ${last.max}, target ${targetY}, ${scrolls} instant scroll(s)`;
      throw new Error(`${error.message} (${detail})`, { cause: error });
    }
    return targetY;
  };
  const scrollToY = async (maxY, label) => {
    const js = `(() => { const y = Math.min(${maxY}, document.documentElement.scrollHeight - window.innerHeight); window.scrollTo(0, y); return y; })()`;
    const y = await ev(js);
    await w(`Math.abs(window.scrollY - ${y}) < 20`, label);
    return y;
  };
  const near = async (y, tol, msg) => assert(Math.abs((await ev(`window.scrollY`)) - y) < tol, msg);
  return { cdp, ev, w, ok, nav, onNewDoc, click, h1, hydrated, inView, scrollAway, scrollToY, near };
}
