import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGitCommand } from "../paseo/packages/server/src/utils/run-git-command.ts";
import {
  resolveBaseRefInput,
  resolveRepositoryDefaultBaseRef,
} from "../paseo/packages/server/src/utils/worktree-base-ref.ts";
import { resolveUniqueLocalBranchName } from "../paseo/packages/server/src/utils/worktree.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const cwd = mkdtempSync(join(tmpdir(), "paseo-packed-refs-"));
try {
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet", "--initial-branch=main");
  git(
    "-c",
    "user.name=Benchmark",
    "-c",
    "user.email=benchmark@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "fixture",
  );
  const oid = git("rev-parse", "HEAD");
  const path = join(cwd, ".git", "packed-refs");
  const file = Bun.file(path);
  const writer = file.writer();
  writer.write("# pack-refs with: peeled fully-peeled sorted\n");
  for (let start = 0; start < count; start += 8192) {
    const lines = Array.from({ length: Math.min(8192, count - start) }, (_, index) => {
      const id = String(start + index).padStart(16, "0");
      return `${oid} refs/heads/fixture-${id}\n`;
    }).join("");
    writer.write(lines);
    await writer.flush();
  }
  writer.write(`${oid} refs/heads/z-target/child\n`);
  await writer.end();
  const exactBase = process.argv.includes("--exact-base");
  const namedBase = process.argv.includes("--named-base");
  const originDefault = process.argv.includes("--origin-default");
  const target = originDefault ? "refs/remotes/origin/main" : "refs/heads/z-target/child";
  if (originDefault) {
    git("update-ref", target, oid);
    git("symbolic-ref", "refs/remotes/origin/HEAD", target);
  }
  const before = performance.now();
  if (originDefault) {
    assert.equal(await resolveRepositoryDefaultBaseRef(cwd), target);
  } else if (exactBase || namedBase) {
    assert.equal(await resolveBaseRefInput(cwd, namedBase ? "z-target/child" : target), target);
  } else {
    assert.equal(await resolveUniqueLocalBranchName(cwd, "z-target"), "z-target-1");
  }
  const wallMs = performance.now() - before;
  let baseline = null;
  if (process.argv.includes("--baseline")) {
    if (exactBase || namedBase || originDefault) {
      const started = performance.now();
      const { stdout, truncated } = await runGitCommand(
        [
          "for-each-ref",
          "--format=%(refname)%00%(symref)%00%(upstream)%00%(upstream:remoteref)",
          "refs/heads/",
          "refs/remotes/",
        ],
        { cwd },
      );
      const refs = new Set(stdout.split("\n").map((line) => line.split("\0", 1)[0]));
      const resolved = refs.has(target) ? target : null;
      assert(truncated || resolved === target);
      baseline = { wallMs: performance.now() - started, truncated, resolved };
    } else {
      baseline = await measureOriginalListing(cwd);
    }
  }
  console.log(JSON.stringify({ count, packedBytes: file.size, wallMs, baseline }));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

async function measureOriginalListing(cwd: string) {
  const started = performance.now();
  const { stdout, truncated } = await runGitCommand(
    ["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"],
    { cwd },
  );
  const branches = new Set(stdout.trim().split("\n").filter(Boolean));
  const includesConflict = [...branches].some((branch) => branch.startsWith("z-target/"));
  return { wallMs: performance.now() - started, truncated, includesConflict };
}
