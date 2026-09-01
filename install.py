#!/usr/bin/env python3
"""Install/uninstall @royenheart/dsh-plugin-skills-manager into a dsh profile.

The package is a self-contained dsh profile bundle (`dsh.bundle.patch`), so
profile reconciliation goes through the official seam: this script forwards to
`dsh plugin --profile <name> add|remove <package>`, exactly like the manual
commands in the dsh publish tutorial. It does not write
`dsh.profile.bundles` or `dependencies` itself; `dsh plugin` owns that
manifest.

Before `install`, the script still rebuilds the plugin's own host/client
bundles: `npm install` runs only when the local toolchain is missing (no
`node_modules/.bin/tsdown`), then `npm run build` always runs. A missing npm is
reported as an error instead of continuing.

Usage:
    python3 install.py install [--profile web] [--home ~/.dsh]
    python3 install.py uninstall [--profile web] [--home ~/.dsh]

Environment: DSH_PROFILE (default web), DSH_HOME (default ~/.dsh).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

PACKAGE = "@royenheart/dsh-plugin-skills-manager"

# The local build produces exactly these two artifacts.
BUILD_ARTIFACTS = ("lib/index.js", "lib/client.js")


def repo_root() -> Path:
    return Path(__file__).resolve().parent


def profile_dir(home: str, profile: str) -> Path:
    return Path(home).expanduser() / "profiles" / profile


def read_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def print_patch_notice() -> None:
    """Remind that dsh itself must be built from the patched source first."""
    patches = sorted(repo_root().glob("patches/*.patch"))
    lines = [
        "NOTE: this plugin requires the deepseek-harness patches in "
        f"{repo_root() / 'patches'} to be applied before the dsh host/client "
        "are built:",
    ]
    lines.extend(f"  {patch.name}" for patch in patches)
    lines.append("See README.md for the exact `git am` steps.")
    print("\n".join(lines), flush=True)


def ensure_built(root: Path) -> None:
    """Build the repository's own host/client bundles before installing.

    `lib/` is generated locally and never versioned, so `install.py` always
    runs the package's own build instead of trusting whatever files happen to
    exist. `npm install` provisions the dev toolchain only when it is missing.
    """
    npm = shutil.which("npm")
    if npm is None:
        raise SystemExit(
            "npm is not on PATH - install Node.js/npm, then run "
            "`npm install && npm run build` inside " + str(root)
        )
    try:
        if not (root / "node_modules" / ".bin" / "tsdown").exists():
            print("installing the repository's own toolchain (npm install)...")
            subprocess.run([npm, "install"], cwd=root, check=True)
        print("building host/client bundles (npm run build)...")
        subprocess.run([npm, "run", "build"], cwd=root, check=True)
    except subprocess.CalledProcessError as error:
        raise SystemExit(
            "build failed (npm exit " + str(error.returncode) + ") - "
            "run `npm install` and `npm run build` inside " + str(root)
            + " to see the diagnostics"
        ) from error
    missing = [str(root / rel) for rel in BUILD_ARTIFACTS if not (root / rel).exists()]
    if missing:
        raise SystemExit(
            "build finished but produced no artifacts: " + ", ".join(missing)
        )


def run_dsh_plugin(profile: str, home: str, args: list[str]) -> None:
    """Forward one `dsh plugin --profile …` operation to the official CLI."""
    dsh = shutil.which("dsh")
    if dsh is None:
        raise SystemExit(
            "dsh is not on PATH - install the patched deepseek-harness first "
            "(dsh plugin owns profile dependencies and dsh.profile.bundles)"
        )
    env = os.environ.copy()
    env["DSH_HOME"] = str(Path(home).expanduser())
    command = [dsh, "plugin", "--profile", profile, *args]
    print("running:", " ".join(command), flush=True)
    try:
        subprocess.run(command, cwd=repo_root(), env=env, check=True)
    except subprocess.CalledProcessError as error:
        raise SystemExit(
            "dsh plugin exited " + str(error.returncode) + "; no profile "
            "manifest changes were written by this script"
        ) from error


def install(args: argparse.Namespace) -> None:
    root = repo_root()
    print_patch_notice()

    # 0. Always rebuild so the profile picks up the current checkout.
    ensure_built(root)

    # 1. Let `dsh plugin add` link/install the checkout and reconcile the
    #    bundle row into `dsh.profile.bundles`. A plain directory spec keeps
    #    the same local-checkout link behavior this installer used to create
    #    by hand.
    run_dsh_plugin(args.profile, args.home, ["add", str(root.resolve())])
    print("installed into profile", repr(args.profile), "with DSH_HOME", args.home)


def uninstall(args: argparse.Namespace) -> None:
    profile = profile_dir(args.home, args.profile)
    manifest_path = profile / "package.json"
    if manifest_path.exists():
        try:
            data = read_json(manifest_path)
        except (OSError, json.JSONDecodeError):
            data = {}
        if PACKAGE in data.get("dependencies", {}):
            run_dsh_plugin(args.profile, args.home, ["remove", PACKAGE])
            print("uninstalled from profile", repr(args.profile), "with DSH_HOME", args.home)
            return
    print("package is not a profile dependency:", PACKAGE)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Install/uninstall the skills-manager dsh plugin locally"
    )
    parser.add_argument("command", choices=["install", "uninstall"])
    parser.add_argument(
        "--profile",
        default=os.environ.get("DSH_PROFILE", "web"),
        help="dsh profile name (default: $DSH_PROFILE or web)",
    )
    parser.add_argument(
        "--home",
        default=os.environ.get("DSH_HOME", "~/.dsh"),
        help="dsh home (default: $DSH_HOME or ~/.dsh)",
    )
    args = parser.parse_args()

    if args.command == "install":
        install(args)
    else:
        uninstall(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
