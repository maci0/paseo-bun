import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CheckoutReadSession } from "../paseo/packages/server/src/utils/checkout-read-session.ts";
import {
  getPaseoWorktreesRoot,
  listGitWorktrees,
  listPaseoWorktrees,
  readWorktreeRegistration,
} from "../paseo/packages/server/src/utils/worktree.ts";
const counts = process.argv.slice(2).map(Number);
const root = mkdtempSync(join(tmpdir(), "paseo-worktree-load-"));
try {
  for (const count of counts.length ? counts : [12, 120, 480]) {
    if (!Number.isSafeInteger(count) || count < 1)
      throw new Error("Expected a positive worktree count");
    const fixture = join(root, String(count));
    const cwd = join(fixture, "repo");
    const worktreesRoot = join(fixture, "managed");
    mkdirSync(cwd, { recursive: true });
    const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
    git("init", "-q");
    git(
      "-c",
      "user.name=Benchmark",
      "-c",
      "user.email=benchmark@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "fixture",
    );
    const managedRoot = await getPaseoWorktreesRoot(cwd, undefined, worktreesRoot);
    const paths = Array.from({ length: count }, (_, i) => join(managedRoot, String(i)));
    for (const path of paths) {
      git("worktree", "add", "--quiet", "--detach", path);
    }
    const registration = await readWorktreeRegistration(
      cwd,
      join(cwd, ".git"),
      new CheckoutReadSession(),
    );
    for (const [name, load, expected] of [
      ["all", () => listGitWorktrees({ cwd }), count + 1],
      ["managed", () => listPaseoWorktrees({ cwd, worktreesRoot }), count],
      [
        "ownership",
        async () => {
          const found: string[] = [];
          for (const path of paths) if (await registration.contains(path)) found.push(path);
          return found;
        },
        count,
      ],
    ] as const) {
      if ((await load()).length !== expected) throw new Error("Warmup did not complete");
      const times: number[] = [];
      const cpu: number[] = [];
      for (let i = 0; i < 9; i++) {
        const started = performance.now();
        const usage = process.cpuUsage();
        if ((await load()).length !== expected) throw new Error("Incomplete result");
        times.push(performance.now() - started);
        const used = process.cpuUsage(usage);
        cpu.push((used.user + used.system) / 1000);
      }
      console.log(
        JSON.stringify({
          count,
          name,
          wallMs: times.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
