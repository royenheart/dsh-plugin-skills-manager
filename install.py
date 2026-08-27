#!/usr/bin/env python3
"""Install/uninstall @royenheart/dsh-plugin-skills-manager into a dsh profile.

The plugin is a dsh profile bundle (`dsh.bundle.patch`), and this script now
installs it the same way the other local dsh plugins do: it symlinks the
checkout into the profile's node_modules, then records the dependency and the
bundle entry directly in the profile `package.json`. No `dsh plugin add` and
no remote spec are involved — this is a local-checkout install only.

Every `install` rebuilds the plugin's own host/client bundles first:
`npm install` is run only when the local toolchain is missing (no
`node_modules/.bin/tsdown`), then `npm run build` always runs. A missing npm
is reported as an error instead of continuing.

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


def node_modules_pkg(profile: Path) -> Path:
    return profile / "node_modules" / PACKAGE


def read_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def write_json(path: Path, data: dict) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


def ensure_profile(profile: Path) -> None:
    manifest = profile / "package.json"
    if not manifest.exists():
        raise SystemExit(
            "profile manifest not found: " + str(manifest)
            + " - initialize the profile first (dsh plugin add)"
        )


def print_patch_notice() -> None:
    """Remind that dsh itself must be built from the patched source first."""
    patches = sorted(repo_root().glob("patches/*.patch"))
    lines = [
        "NOTE: this plugin requires the deepseek-harness patches in "
        f"{repo_root() / 'patches'} to be applied before the dsh host/client "
        "are built:",
    ]
    lines.extend(f"  {patch.name}" for patch in patches)
    lines.append("See README.md for the exact `git apply` steps.")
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


def ensure_link(link: Path, target: Path) -> None:
    """Create/replace a symlink to `target`.

    An existing symlink to the same target is kept. A previous copied install
    (a real directory containing THIS package's `package.json`) is removed;
    anything else is left untouched and the install fails rather than clobbering
    an unknown path.
    """
    link.parent.mkdir(parents=True, exist_ok=True)
    if link.is_symlink():
        try:
            current = Path(os.readlink(link)).resolve()
        except OSError:
            current = None
        if current == target.resolve():
            print("already linked:", link, "->", target)
            return
        print("replacing old symlink:", link)
        link.unlink()
    elif link.exists():
        pkg_json = link / "package.json"
        owned = False
        if pkg_json.exists():
            try:
                owned = read_json(pkg_json).get("name") == PACKAGE
            except (OSError, json.JSONDecodeError):
                owned = False
        if not owned:
            raise SystemExit("refusing to overwrite existing path: " + str(link))
        print("replacing previous copied install:", link)
        if link.is_dir():
            shutil.rmtree(link)
        else:
            link.unlink()
    link.symlink_to(target, target_is_directory=True)
    print("linked:", link, "->", target)


def install(args: argparse.Namespace) -> None:
    root = repo_root()
    profile = profile_dir(args.home, args.profile)
    ensure_profile(profile)

    print_patch_notice()

    # 0. Always rebuild so the profile picks up the current checkout.
    ensure_built(root)

    # 1. Symlink the checkout into the profile node_modules (idempotent).
    ensure_link(node_modules_pkg(profile), root)

    # 2. Add/refresh the dependency + bundle entry in the profile manifest.
    manifest_path = profile / "package.json"
    data = read_json(manifest_path)
    deps = data.setdefault("dependencies", {})
    dep_spec = "link:" + str(root)
    if deps.get(PACKAGE) != dep_spec:
        deps[PACKAGE] = dep_spec
        print("updated dependency:", PACKAGE, "->", dep_spec)
    else:
        print("dependency already present:", PACKAGE)

    dsh = data.setdefault("dsh", {})
    prof = dsh.setdefault("profile", {})
    bundles = prof.setdefault("bundles", [])
    if PACKAGE not in bundles:
        bundles.append(PACKAGE)
        print("added bundle:", PACKAGE)
    else:
        print("bundle already present:", PACKAGE)

    write_json(manifest_path, data)
    print("installed into profile", repr(args.profile), "at", profile)


def uninstall(args: argparse.Namespace) -> None:
    root = repo_root()
    profile = profile_dir(args.home, args.profile)

    link = node_modules_pkg(profile)
    if link.is_symlink():
        link.unlink()
        print("removed link:", link)
    elif link.exists():
        pkg_json = link / "package.json"
        owned = False
        if pkg_json.exists():
            try:
                owned = read_json(pkg_json).get("name") == PACKAGE
            except (OSError, json.JSONDecodeError):
                owned = False
        if owned:
            if link.is_dir():
                shutil.rmtree(link)
            else:
                link.unlink()
            print("removed previous install:", link)
        else:
            print("skipping non-symlink path (not owned by this installer):", link)
    else:
        print("no link present:", link)

    manifest_path = profile / "package.json"
    if manifest_path.exists():
        data = read_json(manifest_path)
        deps = data.get("dependencies", {})
        if PACKAGE in deps:
            del deps[PACKAGE]
            print("removed dependency:", PACKAGE)
        bundles = data.get("dsh", {}).get("profile", {}).get("bundles", [])
        if PACKAGE in bundles:
            bundles.remove(PACKAGE)
            print("removed bundle:", PACKAGE)
        write_json(manifest_path, data)

    print("uninstalled from profile", repr(args.profile), "at", profile)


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
