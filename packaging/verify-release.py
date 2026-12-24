#!/usr/bin/env python3
"""Check package and checksum assets on a Paseo Bun release."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("tag")
args = parser.parse_args()
match = re.fullmatch(r"bun-aot-v(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)", args.tag)
if not match:
    parser.error("expected a bun-aot-v release tag")

version = match[1]
repository = ["--repo", "maci0/paseo-bun"]
release = json.loads(
    subprocess.check_output(["gh", "release", "view", args.tag, *repository, "--json", "assets"])
)
assets = {asset["name"]: asset for asset in release["assets"]}
archives = {
    f"paseo-bun{kind}-{version}-{platform}-aot.tar.gz"
    for kind in ("", "-desktop")
    for platform in ("linux-x64", "darwin-arm64", "darwin-x64", "win32-x64")
}
archives.add(f"Paseo-Bun-{version}-x86_64.AppImage")
archives.add(f"paseo-gpui-{version}-linux-x64.tar.gz")
expected = archives | {f"{name}.sha256" for name in archives}
unexpected = assets.keys() - expected
if unexpected:
    raise SystemExit("Unexpected assets: " + ", ".join(sorted(unexpected)))

available = sorted(name for name in archives if name in assets and f"{name}.sha256" in assets)
if available:
    with tempfile.TemporaryDirectory(prefix="paseo-release-check-") as temporary:
        patterns = [part for name in available for part in ("--pattern", f"{name}.sha256")]
        subprocess.run(
            ["gh", "release", "download", args.tag, *repository, "--dir", temporary, *patterns],
            check=True,
        )
        for name in available:
            sidecar = f"{name}.sha256"
            contents = (Path(temporary) / sidecar).read_bytes()
            if f"sha256:{hashlib.sha256(contents).hexdigest()}" != assets[sidecar]["digest"]:
                raise SystemExit(f"Checksum file digest mismatch: {sidecar}")
            checksum, recorded = contents.decode("ascii").split(maxsplit=1)
            if not re.fullmatch(r"[a-f0-9]{64}", checksum) or recorded.strip().lstrip("*") != name:
                raise SystemExit(f"Invalid checksum file: {sidecar}")
            if assets[name]["size"] <= 0 or assets[name]["digest"] != f"sha256:{checksum}":
                raise SystemExit(f"Package digest mismatch: {name}")
            print(f"{name}: OK")

missing = expected - assets.keys()
if missing:
    raise SystemExit("Missing assets: " + ", ".join(sorted(missing)))
print(f"Verified {len(archives)} package digests and their checksum files.")
