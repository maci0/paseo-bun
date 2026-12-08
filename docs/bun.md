# Building Paseo with native Bun AOT

Based on upstream Paseo 0.20.0 (`9859141ab5edeee07ab516303b527d9da64e7d6a`).
The distribution follows [dsh-bun](https://github.com/maci0/dsh-bun)'s executable
plus runtime-assets layout and reuses its MIT-licensed node-pty EAGAIN adapter.
This fork now uses **native AOT**, rather than dsh-bun's runtime/JIT build.

## Build

Requirements: Linux, Node 22+, npm, tar, and a Bun build that supports
`bun compile`. Tested compiler: `1.4.6-canary.1+b15f51302`; stable Bun 1.4.5 does
not provide this AOT command. Builds target the current host; Linux x64 is the
validated distribution. `bun upgrade --canary` installs Bun's experimental build.

```sh
git clone --recurse-submodules https://github.com/maci0/paseo-bun.git
cd paseo-bun/paseo
npm ci --ignore-scripts --no-audit --no-fund
npm run postinstall
bun run build:bun
bun test scripts/aot-module-path.test.ts
bun run test:bun
```

The build also exports the optimized production web UI, including the indexed
large-tool-history hydration fix.

The build produces:

```text
dist/
  paseo-bun/
    paseo-bun                  native AOT executable
    README.md                  standalone install/run/update instructions
    LICENSE
    build-info.json            version, target, source and compiler provenance
    packages/                  daemon, workers, plugins, skills and native modules
    node_modules/              traced runtime dependencies and workspace links
    aot-entry.js               worker dispatcher used to compile the executable
  paseo-bun-0.20.0-bun.4-linux-x64-aot.tar.gz
  paseo-bun-0.20.0-bun.4-linux-x64-aot.tar.gz.sha256
```

See [distribution instructions](bun-dist.md) for installation and upgrades.
The binary needs the complete distribution directory. Node/npm are build tools;
they are not required to run the packaged daemon and terminals.

## Implementation

`scripts/build-bun.ts` builds upstream JavaScript/assets, traces dependencies,
retains dependency licenses, applies the node-pty adapter, and runs:

```sh
bun compile aot-entry.js --root . --production --trim --aot-allow-code-from-disk --outfile paseo-bun
```

`--trim` removes unused Bun/Node runtime APIs. The archive smoke test checks the
remaining APIs against plugin loading and worker/terminal lifecycle operations.
On the tested compiler it trims about 2.4 MB; Bun conservatively keeps APIs
needed by dynamic imports, generated code and native addons.

The static import graph includes the CLI, supervisor, daemon, terminal worker
and speech worker. The dispatcher selects the requested worker before entering
the CLI. It does not request `BUN_BE_BUN`: native AOT binaries omit Bun's CLI.
Other absolute script paths used by external tools are loaded by the interpreter.

A syntax-aware packaging transform preserves each module's runtime asset path
relative to the installed executable. Disk-loaded worker threads retain their
normal `import.meta.url`. Terminal workers preserve upstream's versioned copies
of their bundle, native dependency and shell integration, including after daemon
restarts. Runtime code strings and comments are not rewritten.

Incremental TypeScript caches live inside `dist/`, and workspace dependency
builds run once, sequentially, reusing improvements explored in turbopaseo.
There are no scriptc FFI adapters or development compilation flags. Native AOT
currently has no compiler cache, so the native stage runs on every build.

The AOT input is upstream's emitted JavaScript. Static application functions
compile to native code, but this does not yet preserve TypeScript annotations
through the AOT stage. Dynamic plugins, external scripts and generated code
remain interpreted. See [Bun's AOT documentation](https://bun.sh/docs/compiler/aot).

## Validation

`bun run test:bun` verifies the archive checksum, extracts that archive outside
the repository, and uses an isolated home and PATH without Node/Bun. It verifies
CLI version/help, absence of Bun CLI mode, external script execution, daemon
startup, all built-in plugins, provider listing, real PTY input/output, terminal
retention across daemon restart and shutdown. Linux `/proc` assertions verify
the supervisor and daemon execute the packaged binary.

The smoke test disables relay, MCP and speech, and inherits no provider
credentials. Voice inference, authenticated agent sessions, desktop/mobile,
non-Linux targets are not validated. The bundled web UI HTML and JavaScript assets
are checked by the archive smoke test. GitHub's Bun workflow
runs these checks and uploads the archive plus checksum as an artifact.

## Updating the Paseo fork

The `paseo/` submodule pins a commit in [maci0/paseo](https://github.com/maci0/paseo).
Keep one fork branch per upstream version, named `<version>-bun`. The current
branch is [0.20.2-bun](https://github.com/maci0/paseo/tree/0.20.2-bun).

For a patch to the current version, start from the latest commit on its branch.
For a new version, replay the current fork branch onto the new upstream tag.
Set `upstream_ref` to the new tag and `next_branch` to the new fork branch name.
Drop commits that only bump an older distribution revision, and set the new
desktop distribution version in its package, Cargo, and Tauri manifests.
Regenerate the npm lockfile from the rebased manifests before installing dependencies.

```sh
git submodule update --init --recursive
fork_branch=$(git config -f .gitmodules --get submodule.paseo.branch)
cd paseo
git fetch origin "$fork_branch"
git switch --detach FETCH_HEAD
git fetch https://github.com/getpaseo/paseo.git "$upstream_ref"
git rebase -i --onto FETCH_HEAD "v${fork_branch%-bun}"
# Resolve any conflicts and update the desktop version before regenerating the lockfile.
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
npm ci --ignore-scripts --no-audit --no-fund
npm run postinstall
npm run build:server
npm run typecheck
npm run lint
git push origin "HEAD:refs/heads/$next_branch"
cd ..
git config -f .gitmodules submodule.paseo.branch "$next_branch"
```

Resolve conflicts and run the focused tests for the paths you changed before
pushing. Dependency patches live in `paseo/patches/`. Check that postinstall
applies them when upstream changes the dependency versions.

Set `_commit` in the root `PKGBUILD` to `git -C paseo rev-parse HEAD`. If the
upstream version changed, update `pkgver` and reset `pkgrel` to 1 in the same file. Regenerate
`.SRCINFO` with `makepkg --printsrcinfo > .SRCINFO`. Commit `paseo`,
`.gitmodules`, `PKGBUILD`, and `.SRCINFO` together in Paseo Bun. CI checks that the Arch
source recipe and the submodule use the same commit.

## Publishing a distribution release

Publish and verify the source pin on `main` first. In the distribution
checkout, choose a new tag that matches the desktop package version and Arch
package revision, such as
`bun-aot-v0.20.0-bun.4`. Create a draft and build its assets from the tagged commit.

```sh
release_tag=bun-aot-v0.20.0-bun.4
git fetch origin main
git tag "$release_tag" FETCH_HEAD
git push origin "refs/tags/$release_tag"
gh release create "$release_tag" --draft --verify-tag --title "Paseo Bun 0.20.0-bun.4"
gh workflow run bun.yml --ref "$release_tag" -f release_tag="$release_tag"
```

The release workflow can restore Rust build caches from `main` for the same OS
and architecture. This lets revision-only Cargo lockfile changes reuse dependency
builds from the default branch.

Check that all matrix jobs passed. The workflow runs platform smoke tests
before uploading assets. Verify the package names and compare their SHA-256
files with the uploaded asset digests before publishing the draft.

```sh
python3 packaging/verify-release.py "$release_tag"
```

After publishing, update the README download links and the binary Arch recipe
in `packaging/arch/paseo-bun-bin` to the published version and desktop archive
checksum. Regenerate that recipe’s `.SRCINFO` from its directory.
