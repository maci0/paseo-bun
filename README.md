<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Paseo Bun" width="380">
  </picture>
</h1>

> [!IMPORTANT]
> Paseo Bun is no longer developed, and this repository is archived. Work continues in
> [turbopaseo](https://github.com/maci0/turbopaseo), native builds of Paseo compiled with Porffor.
>
> The last release is [0.22.4-bun.9](https://github.com/maci0/paseo-bun/releases/tag/bun-aot-v0.22.4-bun.9).
> The commands and download links below still point to 0.22.4-bun.7.

[Paseo](https://github.com/getpaseo/paseo) **0.22.4** repackaged with a native Bun AOT CLI/daemon, an Elysia UI host, a Rust/Tauri v2 desktop window using the system WebView instead of Electron, and UI/server performance patches. Packaging follows [dsh-bun](https://github.com/evinelias/dsh-bun).

[Releases (0.22.4-bun.7)](https://github.com/maci0/paseo-bun/releases/tag/bun-aot-v0.22.4-bun.7) ·
[Desktop guide](docs/bun-desktop.md) ·
[CLI guide](docs/bun-dist.md) ·
[Build from source](docs/bun.md) ·
[Performance](PERFORMANCE.md)

## Quick start

Pick your platform below, or grab an archive directly from the [downloads table](#downloads). No Node, Bun, or Electron installation is required. Your existing Paseo configuration and history stay in `~/.paseo`.

### macOS

Use `darwin-arm64` for Apple Silicon or `darwin-x64` for Intel:

```sh
release_url=https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7
archive=paseo-bun-desktop-0.22.4-bun.7-darwin-arm64-aot.tar.gz
curl -fLO "$release_url/$archive" &&
curl -fLO "$release_url/$archive.sha256" &&
shasum -a 256 -c "$archive.sha256" &&
tar -xzf "$archive" &&
mv "paseo-bun/Paseo Bun.app" /Applications/ &&
xattr -dr com.apple.quarantine "/Applications/Paseo Bun.app" &&
open "/Applications/Paseo Bun.app"
```

Builds are ad-hoc signed without Apple notarization, so clearing the quarantine attribute (or approving the app in System Settings) is needed on first launch.

### Linux x64

Requires glibc 2.39+, GTK 3, and WebKitGTK 4.1 (Ubuntu 24.04 or newer with those libraries installed).

```sh
release_url=https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7
archive=paseo-bun-desktop-0.22.4-bun.7-linux-x64-aot.tar.gz
curl -fLO "$release_url/$archive" &&
curl -fLO "$release_url/$archive.sha256" &&
sha256sum -c "$archive.sha256" &&
tar -xzf "$archive" &&
./paseo-bun/paseo-bun-desktop
```

To install into `~/.local/bin` and add a desktop launcher after extracting:

```sh
mkdir -p "$HOME/.local/bin" &&
install_dir=$(mktemp -d "$HOME/.local/bin/paseo-bun-desktop.XXXXXX") &&
cp -a paseo-bun/. "$install_dir/" &&
ln -sfn "$install_dir/paseo-bun" "$HOME/.local/bin/paseo-bun" &&
ln -sfn "$install_dir/paseo-bun-desktop" "$HOME/.local/bin/paseo-bun-desktop" &&
"$install_dir/install-desktop.sh"
```

On Arch Linux / CachyOS, use the root [PKGBUILD](PKGBUILD) to build from source or [packaging/arch/paseo-bun-bin/PKGBUILD](packaging/arch/paseo-bun-bin/PKGBUILD) for the prebuilt binaries ([instructions](docs/archlinux.md)).

### Windows x64

Requires Microsoft WebView2 Runtime. Download the `win32-x64` archive and its checksum, verify with `Get-FileHash -Algorithm SHA256 <archive>`, then extract and run:

```powershell
tar -xzf paseo-bun-desktop-0.22.4-bun.7-win32-x64-aot.tar.gz
.\paseo-bun\paseo-bun-desktop.exe
```

Builds are not Authenticode signed, so Windows may show a publisher warning. Keep all DLLs and assets in the same directory as the executables.

## Downloads

All downloads are **0.22.4-bun.7**. Linux x64 also ships as an
[AppImage](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/Paseo-Bun-0.22.4-bun.7-x86_64.AppImage)
([SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/Paseo-Bun-0.22.4-bun.7-x86_64.AppImage.sha256)).

The experimental GPUI client for Linux x64 is a separate
[archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-gpui-0.22.4-bun.7-linux-x64.tar.gz)
([SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-gpui-0.22.4-bun.7-linux-x64.tar.gz.sha256)).
It needs a Vulkan driver and connects to a running daemon. Both Arch packages install it as `paseo-gpui`.

| Platform | Desktop | Checksum | CLI / web | Checksum |
| --- | --- | --- | --- | --- |
| Linux x64 | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-linux-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-linux-x64-aot.tar.gz.sha256) | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-linux-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-linux-x64-aot.tar.gz.sha256) |
| macOS Apple Silicon | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-darwin-arm64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-darwin-arm64-aot.tar.gz.sha256) | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-darwin-arm64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-darwin-arm64-aot.tar.gz.sha256) |
| macOS Intel | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-darwin-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-darwin-x64-aot.tar.gz.sha256) | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-darwin-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-darwin-x64-aot.tar.gz.sha256) |
| Windows x64 | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-win32-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-desktop-0.22.4-bun.7-win32-x64-aot.tar.gz.sha256) | [Archive](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-win32-x64-aot.tar.gz) | [SHA-256](https://github.com/maci0/paseo-bun/releases/download/bun-aot-v0.22.4-bun.7/paseo-bun-0.22.4-bun.7-win32-x64-aot.tar.gz.sha256) |

Keep the entire extracted `paseo-bun/` directory together; it holds native addons, bundled plugins, notices, and web assets. Both archive types unpack to `paseo-bun/`, so extract them into separate directories if you compare both. Older releases are on the [releases page](https://github.com/maci0/paseo-bun/releases).

## How it works

The desktop app reuses your running local daemon or starts one automatically, and closing the window leaves the daemon and active agents running. Local daemons are matched by their persisted server ID, while other connected hosts stay remote.

Bun services are compiled with native AOT (`--production --trim`) and the Rust shell is built with release optimizations and LTO. The daemon keeps upstream Express handlers and protocol; Elysia serves the web UI and HTTP/WebSocket proxy inside the system WebView. Dynamic plugins, generated JavaScript, and external scripts stay interpreted.

## Performance

Alongside the Bun AOT and Tauri packaging, this fork carries performance patches for provider session lookup, diff processing, Command Center search, model search, and large timeline hydration. On an isolated Chrome benchmark of 10,000 tool events, indexed history hydration dropped from 6,708.5 ms to 5.8 ms (synthetic hydration only, not full-app or WebKit numbers).

- [Performance improvements and timings](PERFORMANCE.md)
- [Upstream PR status](PERFORMANCE.md#upstream-pr-status)
- [Detailed benchmark results](benchmarks/results.md) and [benchmark commands](benchmarks/README.md)
- [Desktop hydration notes](docs/bun-desktop.md#included-ui-performance-patch)

## Build from source

Install the AOT-capable Bun, Rust, and platform prerequisites listed in the [desktop build guide](docs/bun-desktop.md#build), then run:

```sh
git submodule update --init --recursive
cd paseo
npm ci --ignore-scripts --no-audit --no-fund
bun run postinstall
bun run build:desktop:bun
bun run test:bun
```

Use `bun run build:bun` for the headless CLI/web package. Archives and `.sha256` files are written to `paseo/dist/`, with compiler and source provenance in `build-info.json` and `desktop-info.json`. [GitHub Actions](https://github.com/maci0/paseo-bun/actions/workflows/bun.yml) builds and tests all four targets; see [updating the Paseo fork](docs/bun.md#updating-the-paseo-fork) for release steps.

## Known limitations

This is an experimental prerelease. Electron-specific IPC, embedded Chromium browser automation, and the Electron updater are not included. Voice inference and authenticated model turns have not been validated. macOS and Windows binaries are unsigned.

[Upstream Paseo README](paseo/README.upstream.md) · [License](LICENSE)
