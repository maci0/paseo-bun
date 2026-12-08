import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  startGitCommandMetrics,
  stopGitCommandMetrics,
} from "../paseo/packages/server/src/utils/run-git-command.ts";
import { listComparison } from "../paseo/packages/server/src/server/diff/git.ts";

const untracked = process.argv.includes("--untracked");
const largePatch = process.argv.includes("--large-patch");
const counts = process.argv
  .slice(2)
  .filter((arg) => arg !== "--untracked" && arg !== "--large-patch")
  .map(Number);
const patchBudget = { maxPatchBytes: 256 * 1024 };

for (const count of counts.length ? counts : [12, 120, 480]) {
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error("Expected a positive changed-file count");
  const cwd = mkdtempSync(join(tmpdir(), "paseo-change-load-"));
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
    git("init", "-q");
    const writeFiles = (line: string) => {
      for (let index = 0; index < count; index++) {
        const patchLines =
          largePatch && index === 0
            ? Array.from({ length: 12_000 }, (_, row) => `// ${row} ${line}\n`).join("")
            : "";
        writeFileSync(
          join(cwd, `file-${index}.ts`),
          `export const n = ${index};\n${line}\n${patchLines}`,
        );
      }
    };
    if (!untracked) {
      writeFiles("export const label = 'before';");
      git("add", ".");
    }
    git(
      "-c",
      "user.name=Benchmark",
      "-c",
      "user.email=benchmark@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "fixture",
    );
    writeFiles("export const label = 'after';");

    const compare = {
      cwd,
      base: { kind: "rev", rev: "HEAD" },
      head: { kind: "worktree" },
    } as const;
    const times: number[] = [];
    const cpu: number[] = [];
    let gitCommands = 0;
    let baseTreeLookups = 0;
    for (let i = 0; i <= 9; i++) {
      if (i === 0) startGitCommandMetrics();
      const started = performance.now();
      const usage = process.cpuUsage();
      const result = await listComparison(compare);
      try {
        if (result.files.length !== count) throw new Error("Incomplete file list");
        const selected = largePatch
          ? result.files.find(({ entry }) => entry.path === "file-0.ts")
          : result.files[0];
        if (!selected) throw new Error("Missing selected file");
        result.selectBodies(new Set([selected.entry.path]));
        const body = await result.read(selected, largePatch ? patchBudget : undefined);
        if (largePatch ? body.kind !== "too_large" : body.kind !== "ready" || body.bytes <= 0) {
          throw new Error("Unexpected selected diff body result");
        }
      } finally {
        await result.close();
      }
      if (i === 0) {
        const metrics = stopGitCommandMetrics();
        gitCommands = metrics.started;
        baseTreeLookups = metrics.submissions.filter(({ args }) => args[0] === "ls-tree").length;
        continue;
      }
      times.push(performance.now() - started);
      const used = process.cpuUsage(usage);
      cpu.push((used.user + used.system) / 1000);
    }
    console.log(
      JSON.stringify({
        count,
        kind: untracked ? "untracked" : "tracked",
        largePatch,
        gitCommands,
        baseTreeLookups,
        wallMs: times.sort((a, b) => a - b)[4],
        processCpuMs: cpu.sort((a, b) => a - b)[4],
      }),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
