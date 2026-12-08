import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { listComparison } from "../paseo/packages/server/src/server/diff/git.ts";
import { DiffSubscriptions } from "../paseo/packages/server/src/server/diff/index.ts";

const groups = Number(process.argv[2] ?? 1_000);
const perGroup = Number(process.argv[3] ?? 10_000);
if (![groups, perGroup].every((n) => Number.isSafeInteger(n) && n > 0)) {
  throw new Error("Expected positive group and file counts");
}
const count = groups * perGroup;
const fileOnly = process.argv.includes("--file-only");
const root = mkdtempSync(`${tmpdir()}/paseo-git-tree-changes-`);
try {
  const git = (args: string[], input?: string) =>
    execFileSync(
      "git",
      ["-c", "user.name=Benchmark", "-c", "user.email=bench@example.invalid", ...args],
      { cwd: root, encoding: "utf8", input },
    ).trim();
  git(["init", "-q"]);
  if (process.argv.includes("--attributes")) {
    writeFileSync(`${root}/.gitattributes`, "*.txt diff text working-tree-encoding=UTF-8\n");
  }
  const renamed = process.argv.includes("--rename");
  const pairFlag = process.argv.find((arg) => arg.startsWith("--rename-pairs="));
  const renamePairs = renamed ? Number(pairFlag?.split("=")[1] ?? 1) : 0;
  if (renamed && (!Number.isSafeInteger(renamePairs) || renamePairs < 1)) {
    throw new Error("Expected a positive rename pair count");
  }
  const largeRenames = renamed && process.argv.includes("--large-renames");
  const editedRenames = renamed && (largeRenames || process.argv.includes("--edited-renames"));
  const renameHint = renamed && process.argv.includes("--rename-hint");
  const renameExtension = process.argv.includes("--typescript") ? "ts" : "txt";
  const withParent = renamed || process.argv.includes("--parent");
  const renameBlob = renamed
    ? git(["hash-object", "-w", "--stdin"], "unchanged rename source\n")
    : null;
  function makeTree(content: string, renamePath: string): string {
    const blob = git(["hash-object", "-w", "--stdin"], content);
    const subtree = git(
      ["mktree"],
      Array.from(
        { length: perGroup },
        (_, index) => `100644 blob ${blob}\tfile-${index}.txt\n`,
      ).join(""),
    );
    const directories = Array.from(
      { length: groups },
      (_, index) => `040000 tree ${subtree}\tdir-${index}\n`,
    ).join("");
    const extraFiles = renameBlob
      ? Array.from({ length: renamePairs }, (_, index) => {
          const pairBlob = editedRenames
            ? git(
                ["hash-object", "-w", "--stdin"],
                largeRenames
                  ? `${`pair ${index} ${"x".repeat(1000)}\n`.repeat(8192)}${content}`
                  : `${`unchanged contents for pair ${index}\n`.repeat(12)}${content}`,
              )
            : renameBlob;
          return `100644 blob ${pairBlob}\t${renamePath}-${index}.${renameExtension}\n`;
        }).join("")
      : "";
    return git(["mktree"], directories + extraFiles);
  }
  const parent = withParent
    ? git(["commit-tree", makeTree("before\n", "old-name"), "-m", "Parent"])
    : null;
  const head = git([
    "commit-tree",
    makeTree("example\n", "new-name"),
    ...(parent ? ["-p", parent] : []),
    "-m",
    "Benchmark",
  ]);
  if (fileOnly) {
    const subscriptions = new DiffSubscriptions({
      requestWorkingTreeWatch() {
        throw new Error("A commit file read should not start a watcher");
      },
    });
    const parallelFlag = process.argv.find((arg) => arg.startsWith("--parallel="));
    const parallel = Number(parallelFlag?.split("=")[1] ?? 1);
    if (
      !Number.isSafeInteger(parallel) ||
      parallel < 1 ||
      parallel > (renamed ? renamePairs : count)
    ) {
      throw new Error("Expected a positive parallel count within the fixture's rename count");
    }
    const paths = renamed
      ? Array.from(
          { length: parallel },
          (_, index) => `new-name-${renamePairs - 1 - index}.${renameExtension}`,
        )
      : Array.from({ length: parallel }, (_, index) => {
          const file = count - 1 - index;
          return `dir-${Math.floor(file / perGroup)}/file-${file % perGroup}.txt`;
        });
    const started = performance.now();
    const files = await Promise.all(
      paths.map((path) => subscriptions.readCommitFile({ cwd: root, sha: head, path, renameHint })),
    );
    for (const [index, file] of files.entries()) {
      if (
        file?.path !== paths[index] ||
        (renamed && (file.isNew || file.isDeleted)) ||
        file.additions !== Number(!renamed || editedRenames) ||
        file.deletions !== Number(withParent && (!renamed || editedRenames)) ||
        file.hunks.length !== Number(!renamed || editedRenames)
      ) {
        throw new Error("Expected the requested commit patch");
      }
    }
    console.log(
      JSON.stringify({
        count,
        withParent,
        renamed,
        renamePairs,
        editedRenames,
        largeRenames,
        renameHint,
        renameExtension,
        parallel,
        fileWallMs: performance.now() - started,
      }),
    );
  } else {
    const used = process.cpuUsage();
    const started = performance.now();
    const comparison = await listComparison({
      cwd: root,
      base: { kind: "empty" },
      head: { kind: "rev", rev: head },
    });
    try {
      const listWallMs = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (comparison.files.length !== count) throw new Error(`Expected ${count} changes`);
      const firstFile = comparison.files[0]!;
      comparison.selectBodies(new Set([firstFile.entry.path]));
      const body = await comparison.read(firstFile);
      if (body.kind !== "ready") throw new Error("First patch was not readable");
      console.log(
        JSON.stringify({
          count,
          listWallMs,
          listCpuMs: (consumed.user + consumed.system) / 1000,
          totalWallMs: performance.now() - started,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
    } finally {
      await comparison.close();
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
