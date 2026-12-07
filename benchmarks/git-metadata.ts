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

const counts = process.argv.slice(2).map(Number);
for (const count of counts.length ? counts : [120, 1_200]) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Expected a positive worktree count");
  const root = `/paseo-benchmark-${process.pid}/.git`;
  const paths = await GitObservationPaths.create(root);
  workspaceTargets.clear();
  const events: { path: string; type: "update" }[] = [];
  for (let i = 0; i < count; i++) {
    const gitDir = `${root}/worktrees/worktree-${i}`;
    workspaceTargets.set(String(i), {
      latestFacts: { isGit: true, absoluteGitDir: gitDir },
      // The fixture has missing roots and no aliases. Skip filesystem probes during seeding.
      gitDirPaths: Reflect.construct(GitObservationPaths, [gitDir, gitDir, [gitDir], false]),
    });
    if (i < 500) events.push({ path: `${gitDir}/index`, type: "update" });
  }
  const target = { paths, workspaceKeys: new Set(workspaceTargets.keys()) };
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
      events: events.length,
      samples,
      firstBatchWallMs,
      wallMs: wall.sort((a, b) => a - b)[Math.floor(samples / 2)],
      processCpuMs: cpu.sort((a, b) => a - b)[Math.floor(samples / 2)],
    }),
  );
}
