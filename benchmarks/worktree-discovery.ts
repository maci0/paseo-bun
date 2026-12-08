import {
  isBranchCheckedOut,
  readGitWorktreeEntries,
} from "../paseo/packages/server/src/utils/worktree.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const buffered = process.argv.includes("--buffered");
const branch = process.argv.find((argument) => argument.startsWith("--branch="))?.slice(9);
if (!Number.isSafeInteger(count) || count < 1)
  throw new Error("Expected a positive worktree count");
const oid = "0123456789abcdef0123456789abcdef01234567";
const used = process.cpuUsage();
const started = performance.now();
const generateListing: NonNullable<Parameters<typeof readGitWorktreeEntries>[1]> = async (
  _args,
  options,
) => {
  const chunks: string[] = [];
  for (let start = 0; start < count; start += 8192) {
    const chunk = Array.from({ length: Math.min(8192, count - start) }, (_, index) => {
      const id = start + index;
      return `worktree /synthetic/checkout-${id}\0HEAD ${oid}\0branch refs/heads/branch-${id}\0\0`;
    }).join("");
    if (buffered) chunks.push(chunk);
    else options.onStdout!(Buffer.from(chunk));
  }
  return {
    stdout: chunks.join(""),
    stderr: "",
    exitCode: 0,
    truncated: false,
    signal: null,
  };
};
const listing =
  branch === undefined ? await readGitWorktreeEntries("/synthetic", generateListing) : null;
const found =
  branch === undefined ? null : await isBranchCheckedOut("/synthetic", branch, generateListing);
const elapsed = performance.now() - started;
const consumed = process.cpuUsage(used);
if (
  listing &&
  (!listing.exact ||
    listing.entries.length !== count ||
    listing.entries[0]?.path !== "/synthetic/checkout-0" ||
    listing.entries.at(-1)?.branchName !== `branch-${count - 1}`)
) {
  throw new Error("Incomplete worktree listing");
}
if (branch !== undefined) {
  const index = Number(branch.slice("branch-".length));
  const exists =
    Number.isSafeInteger(index) && index >= 0 && index < count && branch === `branch-${index}`;
  if (found !== exists) throw new Error("Unexpected branch lookup result");
}
console.log(
  JSON.stringify({
    count,
    buffered,
    branch,
    found,
    wallMs: elapsed,
    processCpuMs: (consumed.user + consumed.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
