import { GitObservationPaths } from "../paseo/packages/server/src/server/git-observation-paths.ts";
import { WorkspaceGitServiceImpl } from "../paseo/packages/server/src/server/workspace-git-service.ts";

interface MetadataTarget {
  paths: GitObservationPaths;
  workspaceKeys: Set<string>;
}

const workspaceTargets = new Map<
  string,
  { latestFacts: { isGit: true; absoluteGitDir: string }; gitDirPaths: GitObservationPaths }
>();
const service = Object.assign(Object.create(WorkspaceGitServiceImpl.prototype), {
  workspaceTargets,
}) as {
  routeRepoMetadataEvents(
    target: MetadataTarget,
    events: { path: string; type: "update" }[],
  ): Map<string, { refreshBase: boolean; structural: boolean }> | null;
};

const mainCheckout = process.argv.includes("--main");
const counts = process.argv
  .slice(2)
  .filter((arg) => arg !== "--main")
  .map(Number);
const { createOwnerIndex } = GitObservationPaths as typeof GitObservationPaths & {
  createOwnerIndex?: () => { set(key: string, paths: GitObservationPaths): void };
};
for (const count of counts.length ? counts : [120, 1_200]) {
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error("Expected a positive worktree count");
  const root = `/paseo-benchmark-${process.pid}/.git`;
  const paths = await GitObservationPaths.create(root);
  const gitDirOwners = createOwnerIndex?.();
  const mainGitDirOwners = new Set<string>();
  workspaceTargets.clear();
  const events: { path: string; type: "update" }[] = [];
  const registrationStart = performance.now();
  for (let i = 0; i < count; i++) {
    const key = String(i);
    const isMain = mainCheckout && i === 0;
    const gitDir = isMain ? root : `${root}/worktrees/worktree-${i}`;
    // The fixture has missing roots and no aliases. Skip filesystem probes during seeding.
    const gitDirPaths: GitObservationPaths = Reflect.construct(GitObservationPaths, [
      gitDir,
      gitDir,
      [gitDir],
      false,
    ]);
    workspaceTargets.set(key, {
      latestFacts: { isGit: true, absoluteGitDir: gitDir },
      gitDirPaths,
    });
    if (isMain) mainGitDirOwners.add(key);
    else gitDirOwners?.set(key, gitDirPaths);
    if (isMain || (!mainCheckout && i < 500))
      events.push({ path: `${gitDir}/index`, type: "update" });
  }
  const target = {
    paths,
    workspaceKeys: new Set(workspaceTargets.keys()),
    gitDirOwners,
    mainGitDirOwners,
  };
  const registrationWallMs = performance.now() - registrationStart;
  const wall: number[] = [];
  const cpu: number[] = [];
  let firstBatchWallMs = 0;
  const samples = count >= 1_000_000 ? 3 : 9;
  for (let run = 0; run <= samples; run++) {
    const used = process.cpuUsage();
    const started = performance.now();
    const result = service.routeRepoMetadataEvents(target, events);
    const elapsed = performance.now() - started;
    const consumed = process.cpuUsage(used);
    if (result?.size !== events.length || events.some((_, i) => !result.has(String(i)))) {
      throw new Error("Metadata routing missed a worktree or refreshed unrelated worktrees");
    }
    if (run === 0) {
      firstBatchWallMs = elapsed;
      continue;
    }
    wall.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
  console.log(
    JSON.stringify({
      worktrees: count,
      scenario: mainCheckout ? "main-index" : "private-index",
      events: events.length,
      samples,
      registrationWallMs,
      firstBatchWallMs,
      peakRssKiB: process.resourceUsage().maxRSS,
      wallMs: wall.sort((a, b) => a - b)[Math.floor(samples / 2)],
      processCpuMs: cpu.sort((a, b) => a - b)[Math.floor(samples / 2)],
    }),
  );
}
