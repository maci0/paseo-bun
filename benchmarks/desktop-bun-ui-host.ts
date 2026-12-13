import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Elysia } from "../paseo/packages/desktop-bun/node_modules/elysia";
import { createUiHost } from "../paseo/packages/desktop-bun/src/ui-host.js";
import { downloadVerifiedArchive } from "../paseo/packages/desktop-bun/src/updater.js";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineAssetCacheControl(pathname: string) {
  if (pathname.endsWith(".html")) return "no-cache";
  if (pathname.startsWith("/_expo/static/") && /-[0-9a-f]{32}\.(?:js|css)$/.test(pathname)) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

function createBaselineUiHost({
  webRoot,
  daemonUrl,
  port = 0,
  localServerId = null,
}: {
  webRoot: string;
  daemonUrl: string;
  port?: number;
  localServerId?: string | null;
}) {
  const root = path.resolve(webRoot);
  const target = new URL(daemonUrl);
  let server: ReturnType<typeof Bun.serve>;
  const allowed = (request: Request) => {
    const hosts = [`127.0.0.1:${server.port}`, `localhost:${server.port}`];
    const origin = request.headers.get("origin");
    return (
      hosts.includes(request.headers.get("host") ?? "") &&
      (!origin || hosts.some((host) => origin === `http://${host}`))
    );
  };
  const indexResponse = async () => {
    const html = await Bun.file(path.join(root, "index.html")).text();
    const hint = { listen: `127.0.0.1:${server.port}`, useTls: false, label: "Paseo Bun" };
    const identity = JSON.stringify(localServerId).replace(/</g, "\\u003c");
    const matchMediaCache = `(()=>{const o=window.matchMedia?.bind(window);if(!o)return;const c=new Map();window.matchMedia=(q)=>{let m=c.get(q);if(!m){m=o(q);if(c.size<64)c.set(q,m);}return m;};})();`;
    const script = `<script>${matchMediaCache}window.__PASEO_INITIAL_DAEMON_CONNECTION__=${JSON.stringify(hint)};window.__PASEO_LOCAL_DAEMON_SERVER_ID__=${identity};window.__PASEO_BUN_DESKTOP__=true</script>`;
    return new Response(html.replace(/<\/head>/i, `${script}</head>`), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
    });
  };
  const app = new Elysia()
    .get("/__paseo_ui/health", () => ({ ok: true, framework: "elysia", daemon: target.origin }))
    .get("*", async ({ request }) => {
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response("Invalid path", { status: 400 });
      }
      const filePath = path.resolve(root, "." + pathname);
      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (filePath === path.join(root, "index.html")) return indexResponse();
      const file = Bun.file(filePath);
      if (filePath !== root && (await file.exists())) {
        return new Response(file, {
          headers: {
            "Cache-Control": baselineAssetCacheControl(pathname),
          },
        });
      }
      if (path.extname(pathname)) return new Response("Not found", { status: 404 });
      return indexResponse();
    });
  server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request) {
      if (!allowed(request)) return new Response("Forbidden", { status: 403 });
      if (
        new URL(request.url).pathname === "/ws" &&
        request.headers.get("upgrade")?.toLowerCase() === "websocket"
      ) {
        return new Response("Upgrade not benchmarked", { status: 501 });
      }
      return app.fetch(request);
    },
  });
  return {
    server,
    url: `http://127.0.0.1:${server.port}`,
    stop() {
      server.stop(true);
    },
  };
}

function readChecksum(text: string) {
  const digest = text.trim().split(/\s+/)[0]?.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digest ?? "")) throw new Error("Release checksum is unreadable");
  return digest!;
}

async function baselineDownloadVerifiedArchive(
  update: { name: string; archiveUrl: string; checksumUrl: string },
  { fetchImpl, directory }: { fetchImpl: (url: string) => Promise<Response>; directory: string },
) {
  const [archiveResponse, checksumResponse] = await Promise.all([
    fetchImpl(update.archiveUrl),
    fetchImpl(update.checksumUrl),
  ]);
  if (!archiveResponse.ok || !checksumResponse.ok) throw new Error("Update download failed");
  const bytes = Buffer.from(await archiveResponse.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== readChecksum(await checksumResponse.text())) {
    throw new Error("Update checksum does not match the archive");
  }
  const archivePath = path.join(directory, update.name);
  writeFileSync(archivePath, bytes);
  return archivePath;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

async function benchAsync(fn: () => Promise<void>, warmup: number, runs: number): Promise<number> {
  for (let i = 0; i < warmup; i += 1) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

// ---------------------------------------------------------------------------
// Isolated child-process mode for uncontaminated 32 MiB archive RSS/lag metrics
// ---------------------------------------------------------------------------

const modeArg = process.argv.find((arg) => arg.startsWith("--archive-mode="));
if (modeArg) {
  const mode = modeArg.slice("--archive-mode=".length);
  const fixturePath = process.argv[process.argv.indexOf("--fixture") + 1]!;
  const expectedDigest = process.argv[process.argv.indexOf("--digest") + 1]!;
  const archiveName = process.argv[process.argv.indexOf("--name") + 1]!;
  const expectedBytes = Number(process.argv[process.argv.indexOf("--bytes") + 1]!);
  const outDir = mkdtempSync(path.join(tmpdir(), `paseo-archive-${mode}-`));

  try {
    const fetchImpl = async (url: string): Promise<Response> => {
      if (url.endsWith(".sha256")) {
        return new Response(`${expectedDigest}  ${archiveName}\n`);
      }
      return new Response(Bun.file(fixturePath).stream());
    };
    const update = {
      name: archiveName,
      archiveUrl: `https://example.test/${archiveName}`,
      checksumUrl: `https://example.test/${archiveName}.sha256`,
    };

    Bun.gc(true);
    const before = process.memoryUsage();
    let peakRss = before.rss;
    let peakHeap = before.heapUsed;
    let lastTick = performance.now();
    let maxLagMs = 0;

    const timer = setInterval(() => {
      const now = performance.now();
      const lag = Math.max(0, now - lastTick - 2);
      if (lag > maxLagMs) maxLagMs = lag;
      lastTick = now;
      const mem = process.memoryUsage();
      if (mem.rss > peakRss) peakRss = mem.rss;
      if (mem.heapUsed > peakHeap) peakHeap = mem.heapUsed;
    }, 2);

    const start = performance.now();
    let archivePath: string;
    try {
      archivePath =
        mode === "baseline"
          ? await baselineDownloadVerifiedArchive(update, { fetchImpl, directory: outDir })
          : await downloadVerifiedArchive(update, { fetchImpl, directory: outDir });
    } finally {
      clearInterval(timer);
    }
    const elapsedMs = performance.now() - start;
    const finalLag = Math.max(0, performance.now() - lastTick - 2);
    if (finalLag > maxLagMs) maxLagMs = finalLag;
    const after = process.memoryUsage();
    if (after.rss > peakRss) peakRss = after.rss;
    if (after.heapUsed > peakHeap) peakHeap = after.heapUsed;

    const written = readFileSync(archivePath);
    assert.equal(written.byteLength, expectedBytes, `${mode} archive size mismatch`);
    assert.equal(
      createHash("sha256").update(written).digest("hex"),
      expectedDigest,
      `${mode} archive sha256 mismatch`,
    );

    process.stdout.write(
      JSON.stringify({
        elapsedMs,
        rssDelta: Math.max(0, peakRss - before.rss),
        heapDelta: Math.max(0, peakHeap - before.heapUsed),
        maxLagMs,
      }),
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Part 1: UI host indexResponse & static request handling (1,000 requests)
// ---------------------------------------------------------------------------

const workDir = mkdtempSync(path.join(tmpdir(), "paseo-desktop-bun-bench-"));

try {
  const webRoot = path.join(workDir, "web");
  mkdirSync(path.join(webRoot, "_expo/static/js/web"), { recursive: true });
  const headPadding = `<meta name="description" content="${"paseo-desktop-ui-".repeat(800)}">`;
  const indexHtml = `<!doctype html><html><head><meta charset="utf-8">${headPadding}<title>Paseo</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
  writeFileSync(path.join(webRoot, "index.html"), indexHtml);
  writeFileSync(path.join(webRoot, "app.js"), `console.log("${"paseo".repeat(800)}");`);
  writeFileSync(
    path.join(webRoot, "_expo/static/js/web/index-0123456789abcdef0123456789abcdef.js"),
    `export const bundle = "${"expo".repeat(800)}";`,
  );

  const baselineHost = createBaselineUiHost({
    webRoot,
    daemonUrl: "http://127.0.0.1:6768",
    port: 0,
    localServerId: "srv_bench",
  });
  const optimizedHost = createUiHost({
    webRoot,
    daemonUrl: "http://127.0.0.1:6768",
    port: 0,
    localServerId: "srv_bench",
  });

  try {
    // Equivalence checks across routes & headers
    const normalizePort = (text: string, port: number) =>
      text.replaceAll(`127.0.0.1:${port}`, "127.0.0.1:PORT");

    for (const route of [
      "/",
      "/index.html",
      "/workspaces/one",
      "/app.js",
      "/_expo/static/js/web/index-0123456789abcdef0123456789abcdef.js",
      "/missing.js",
      "/%2e%2e%2fsecret",
    ]) {
      const [baseRes, optRes] = await Promise.all([
        fetch(baselineHost.url + route),
        fetch(optimizedHost.url + route),
      ]);
      assert.equal(optRes.status, baseRes.status, `status mismatch on ${route}`);
      assert.equal(
        optRes.headers.get("cache-control"),
        baseRes.headers.get("cache-control"),
        `cache-control mismatch on ${route}`,
      );
      const [baseText, optText] = await Promise.all([baseRes.text(), optRes.text()]);
      assert.equal(
        normalizePort(optText, optimizedHost.server.port),
        normalizePort(baseText, baselineHost.server.port),
        `body mismatch on ${route}`,
      );
    }

    const REQUEST_COUNT = 1000;
    const CONCURRENCY = 20;
    const runBatch = async (baseUrl: string, routes: readonly string[]) => {
      let cursor = 0;
      const worker = async () => {
        while (cursor < REQUEST_COUNT) {
          const idx = cursor;
          cursor += 1;
          const res = await fetch(baseUrl + routes[idx % routes.length]!);
          await res.arrayBuffer();
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    };

    const spaRoutes = ["/", "/workspaces/one", "/workspaces/two", "/index.html"] as const;
    const mixedRoutes = [
      "/",
      "/workspaces/one",
      "/app.js",
      "/_expo/static/js/web/index-0123456789abcdef0123456789abcdef.js",
      "/index.html",
    ] as const;

    const baseSpaMs = await benchAsync(() => runBatch(baselineHost.url, spaRoutes), 1, 3);
    const optSpaMs = await benchAsync(() => runBatch(optimizedHost.url, spaRoutes), 1, 3);

    const baseMixedMs = await benchAsync(() => runBatch(baselineHost.url, mixedRoutes), 1, 3);
    const optMixedMs = await benchAsync(() => runBatch(optimizedHost.url, mixedRoutes), 1, 3);

    console.log("Desktop-Bun UI Host & Updater Benchmark");
    console.log("=".repeat(88));
    console.log(
      `SPA indexResponse (${REQUEST_COUNT} reqs): baseline ${baseSpaMs.toFixed(2)} ms | optimized ${optSpaMs.toFixed(2)} ms | ${(baseSpaMs / optSpaMs).toFixed(2)}x (${(((baseSpaMs - optSpaMs) / baseSpaMs) * 100).toFixed(1)}% faster)`,
    );
    console.log(
      `Mixed static+SPA (${REQUEST_COUNT} reqs): baseline ${baseMixedMs.toFixed(2)} ms | optimized ${optMixedMs.toFixed(2)} ms | ${(baseMixedMs / optMixedMs).toFixed(2)}x (${(((baseMixedMs - optMixedMs) / baseMixedMs) * 100).toFixed(1)}% faster)`,
    );
  } finally {
    baselineHost.stop();
    optimizedHost.stop();
  }

  // -------------------------------------------------------------------------
  // Part 2: Streaming archive verification (32 MiB archive, isolated runs)
  // -------------------------------------------------------------------------

  const ARCHIVE_BYTES = 32 * 1024 * 1024;
  const CHUNK_SIZE = 64 * 1024;
  const CHUNK_COUNT = ARCHIVE_BYTES / CHUNK_SIZE;
  const archiveName = "paseo-bun-desktop-0.17.0-linux-x64-aot.tar.gz";

  const fixtureArchivePath = path.join(workDir, "fixture-32mb.tar.gz");
  const expectedHash = createHash("sha256");
  {
    const writer = Bun.file(fixtureArchivePath).writer({ highWaterMark: 256 * 1024 });
    const chunk = new Uint8Array(CHUNK_SIZE);
    const view = new DataView(chunk.buffer);
    for (let i = 0; i < CHUNK_COUNT; i += 1) {
      chunk.fill((i * 31 + 17) & 0xff);
      view.setUint32(0, i, true);
      expectedHash.update(chunk);
      writer.write(chunk);
    }
    await writer.end();
  }
  const expectedDigest = expectedHash.digest("hex");

  interface ArchiveMetrics {
    elapsedMs: number;
    rssDelta: number;
    heapDelta: number;
    maxLagMs: number;
  }

  const runIsolatedArchive = (mode: "baseline" | "optimized"): ArchiveMetrics => {
    const proc = Bun.spawnSync(
      [
        process.execPath,
        import.meta.filename,
        `--archive-mode=${mode}`,
        "--fixture",
        fixtureArchivePath,
        "--digest",
        expectedDigest,
        "--name",
        archiveName,
        "--bytes",
        String(ARCHIVE_BYTES),
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    if (proc.exitCode !== 0) {
      throw new Error(`Archive benchmark (${mode}) failed: ${proc.stderr.toString()}`);
    }
    return JSON.parse(proc.stdout.toString()) as ArchiveMetrics;
  };

  const baseRuns: ArchiveMetrics[] = [];
  const optRuns: ArchiveMetrics[] = [];
  for (let i = 0; i < 3; i += 1) {
    baseRuns.push(runIsolatedArchive("baseline"));
    optRuns.push(runIsolatedArchive("optimized"));
  }

  const baseArchiveMs = median(baseRuns.map((r) => r.elapsedMs));
  const optArchiveMs = median(optRuns.map((r) => r.elapsedMs));
  const baseRssDelta = median(baseRuns.map((r) => r.rssDelta));
  const optRssDelta = median(optRuns.map((r) => r.rssDelta));
  const baseHeapDelta = median(baseRuns.map((r) => r.heapDelta));
  const optHeapDelta = median(optRuns.map((r) => r.heapDelta));
  const baseLagMs = median(baseRuns.map((r) => r.maxLagMs));
  const optLagMs = median(optRuns.map((r) => r.maxLagMs));

  console.log(
    `32 MiB archive verify (time): baseline ${baseArchiveMs.toFixed(2)} ms | optimized ${optArchiveMs.toFixed(2)} ms | ${(baseArchiveMs / optArchiveMs).toFixed(2)}x`,
  );
  console.log(
    `32 MiB archive verify (peak RSS delta): baseline +${formatMiB(baseRssDelta)} | optimized +${formatMiB(optRssDelta)}`,
  );
  console.log(
    `32 MiB archive verify (peak heap delta): baseline +${formatMiB(baseHeapDelta)} | optimized +${formatMiB(optHeapDelta)}`,
  );
  console.log(
    `32 MiB archive verify (max event-loop lag): baseline ${baseLagMs.toFixed(2)} ms | optimized ${optLagMs.toFixed(2)} ms`,
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
