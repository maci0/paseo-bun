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

for (const count of [120, 1_200]) {
  const root = `/paseo-benchmark-${process.pid}/.git`;
  const paths = await GitObservationPaths.create(root);
  workspaceTargets.clear();
  const events: { path: string; type: "update" }[] = [];
  for (let i = 0; i < count; i++) {
    const gitDir = `${root}/worktrees/worktree-${i}`;
    workspaceTargets.set(String(i), {
      latestFacts: { isGit: true, absoluteGitDir: gitDir },
      gitDirPaths: await GitObservationPaths.create(gitDir),
    });
    if (i < 500) events.push({ path: `${gitDir}/index`, type: "update" });
  }
  const target = { paths, workspaceKeys: new Set(workspaceTargets.keys()) };
  const wall: number[] = [];
  const cpu: number[] = [];
  for (let run = 0; run <= 9; run++) {
    const used = process.cpuUsage();
    const started = performance.now();
    const result = service.routeRepoMetadataEvents(target, events);
    const elapsed = performance.now() - started;
    const consumed = process.cpuUsage(used);
    if (result?.size !== events.length || events.some((_, i) => !result.has(String(i)))) {
      throw new Error("Metadata routing missed a worktree or refreshed unrelated worktrees");
    }
    if (run === 0) continue;
    wall.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
  console.log(
    JSON.stringify({
      worktrees: count,
      events: events.length,
      wallMs: wall.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
