import { WorkspaceGitServiceImpl } from "../paseo/packages/server/src/server/workspace-git-service.ts";

interface WatchTarget {
  watchPath: string;
  knownDirectories: Set<string>;
  pendingKnownDirectories: Set<string>;
}

const removeDeleted = (
  WorkspaceGitServiceImpl.prototype as unknown as {
    removeDeletedKnownDirectories(
      target: WatchTarget,
      events: { path: string; type: "delete" }[],
    ): void;
  }
).removeDeletedKnownDirectories;

for (const count of [100, 1_000, 5_000]) {
  const watchPath = "/benchmark/repo";
  const roots = Array.from({ length: count }, (_, index) => `${watchPath}/dir-${index}`);
  const directories = roots.flatMap((root) => [root, `${root}/nested`]);
  const events = roots
    .filter((_, index) => index % 10 === 0)
    .map((path) => ({ path, type: "delete" as const }));
  const times: number[] = [];
  const cpu: number[] = [];
  for (let run = 0; run <= 9; run++) {
    const target = {
      watchPath,
      knownDirectories: new Set(directories),
      pendingKnownDirectories: new Set(directories),
    };
    const used = process.cpuUsage();
    const started = performance.now();
    removeDeleted.call(WorkspaceGitServiceImpl.prototype, target, events);
    const elapsed = performance.now() - started;
    const consumed = process.cpuUsage(used);
    const expected = directories.length - events.length * 2;
    if (
      target.knownDirectories.size !== expected ||
      target.pendingKnownDirectories.size !== expected
    ) {
      throw new Error("Incomplete directory retirement");
    }
    if (run === 0) continue;
    times.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
  console.log(
    JSON.stringify({
      directories: directories.length,
      deletes: events.length,
      wallMs: times.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
