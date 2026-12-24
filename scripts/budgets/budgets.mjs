// Performance and size budgets checked by `node scripts/check-budgets.mjs`.
// Time budgets catch order-of-magnitude regressions on slow CI runners; size budgets leave 10-25% headroom.
export const SESSIONS_PER_AGENT = 2500;
export const LARGE_SESSION_BYTES = 100 * 1000 * 1000;

const UNIT_SCALE = { ms: 1, kb: 1000, mb: 1000 * 1000 };

// id | unit | scale | limit | enforced | label | reason
const SPEC = `
first-rows-cold       | ms    | ms | 10000 | 1 | First rows, cold (5,000 sessions, no index) | Laptop 1.0-1.8 s (3.6 s loaded); 10 s catches 5x start-path regressions.
first-rows-warm       | ms    | ms | 5000  | 1 | First rows, warm (index present)            | Laptop 0.22-0.40 s; 5 s catches 12-20x warm-start regressions.
all-summaries-cold    | ms    | ms | 30000 | 0 | All summaries done, cold                    | Laptop 3.2-4.9 s; reported only (scales with runner cores).
large-session-view    | ms    | ms | 15000 | 1 | Large session (100 MB) to get-trace-view    | Laptop 0.52-0.89 s for 103 MB Codex rollout; 15 s catches load/toView regressions.
large-session-rss     | bytes | mb | 1000  | 1 | Large session (100 MB), peak RSS            | Laptop 400-500 MB; 1 GB fails if peak roughly doubles.
web-raw               | bytes | kb | 600   | 1 | Web bundle JS + CSS, raw                    | 540.3 kB single-script web build; ~11% headroom.
web-gzip              | bytes | kb | 175   | 1 | Web bundle JS + CSS, gzip                   | 155.8 kB gzipped web build; ~12% headroom.
cli-mjs               | bytes | kb | 1550  | 1 | dist/cli.mjs                                | 1,293.8 kB with agent-kit, MCP tools, and price snapshot; ~20% headroom.
tarball               | bytes | kb | 910   | 1 | Packed tarball (pnpm pack)                  | 793.6 kB with agent-kit 0.30.0, MCP tools, SKILL.md, and live-follow; ~15% headroom.
dsh-client-raw        | bytes | kb | 420   | 1 | dsh plugin dist/client.js, raw              | 347.0 kB embedded workspace element + React wrapper; ~20% headroom.
dsh-client-gzip       | bytes | kb | 120   | 1 | dsh plugin dist/client.js, gzip             | 96.7 kB gzipped; ~20% headroom.
dsh-report-shell-raw  | bytes | kb | 480   | 1 | dsh plugin dist/report-shell.html, raw      | 401.2 kB pre-baked system-font report shell; ~20% headroom.
dsh-report-shell-gzip | bytes | kb | 135   | 1 | dsh plugin dist/report-shell.html, gzip     | 111.9 kB gzipped; ~20% headroom.
dsh-host              | bytes | kb | 1260  | 1 | dsh plugin dist/host.mjs                    | 1,108.9 kB DevFrame-free server core + agent-kit 0.30.0; ~14% headroom.
dsh-tarball           | bytes | kb | 650   | 1 | dsh plugin tarball (pnpm pack)              | 561.6 kB plugin tarball with report shell, notices, icon, and cordis.patch.yml; ~16% headroom.
`;

export const BUDGETS = SPEC.trim()
  .split("\n")
  .map((line) => {
    const [id, unit, scale, limit, enforced, label, reason] = line.split("|").map((s) => s.trim());
    return { id, label, unit, limit: Number(limit) * UNIT_SCALE[scale], enforced: enforced === "1", reason };
  });
