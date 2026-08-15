#!/usr/bin/env python3
"""Install/uninstall @maintainall/dsh-plugin-skills-manager into a dsh profile.

The plugin is a dsh profile bundle (`dsh.bundle.patch`), so `dsh plugin add`
reconciles it into `dsh.profile.bundles` automatically — no maintainall.yml
or cordis:include entry is maintained.

Install order:
  1. default: `dsh plugin add <package repository url>` (git-hosted install;
     the package `prepare` script builds lib/ on install, subject to pnpm's
     `allowBuilds` setting in the profile's pnpm-workspace.yaml);
  2. fallback: build a local checkout and `dsh plugin add file:<dir>`
     (copies the package into the profile, so the checkout can live in /tmp
     and be deleted afterwards).

Usage:
  python3 install.py install [--spec <pnpm-spec>] [--local-dir <dir>]
                             [--profile web] [--skip-build] [--dry-run]
  python3 install.py uninstall [--profile web] [--dry-run]

Environment: DSH_PROFILE (default web), DSH_HOME (default ~/.dsh).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import textwrap
from pathlib import Path
from typing import NoReturn

PLUGIN_DIR = Path(__file__).resolve().parent
PACKAGE_JSON = PLUGIN_DIR / 'package.json'

PATCH_NOTICE = textwrap.dedent(
    '''\
    NOTE: this plugin requires the two deepseek-harness patches in
    {patches} to be applied before the dsh host/client are built:
      0001 -> sidebar.workspaces.entry (discussion #1413)
      0002 -> skill.list source/cwd + web settings opt-in + deny-wins (discussion #1427)
    See README.md for the exact `git am` steps.
    '''
)


def log(message: str) -> None:
    print(f'==> {message}')


def fail(message: str) -> NoReturn:
    print(f'error: {message}', file=sys.stderr)
    raise SystemExit(1)


def package_name(package_json: Path | None = None) -> str:
    path = package_json or PACKAGE_JSON
    if not path.is_file():
        fail(f'{path} not found')
    data = json.loads(path.read_text(encoding='utf-8'))
    name = data.get('name')
    if not isinstance(name, str) or not name:
        fail(f'{path} has no valid "name"')
    return name


def repository_url(package_json: Path | None = None) -> str | None:
    path = package_json or PACKAGE_JSON
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding='utf-8'))
    repository = data.get('repository')
    if isinstance(repository, str):
        return repository
    if isinstance(repository, dict) and isinstance(repository.get('url'), str):
        return repository['url']
    return None


def dsh_command() -> list[str]:
    if shutil.which('dsh') is not None:
        return ['dsh']
    if shutil.which('npx') is not None:
        return ['npx', '@deepseek-ai/dsh']
    fail('neither `dsh` nor `npx` found on PATH')


def run(command: list[str], *, dry_run: bool, cwd: Path | None = None) -> None:
    print(f'$ {" ".join(command)}')
    if dry_run:
        return
    completed = subprocess.run(command, cwd=cwd)
    if completed.returncode != 0:
        fail(f'command failed ({completed.returncode}): {" ".join(command)}')


def build(local_dir: Path, args: argparse.Namespace) -> None:
    if args.skip_build:
        log(f'skip build (--skip-build) in {local_dir}')
        return
    log(f'build {local_dir.name}')
    run(['npm', 'install', '--no-audit', '--no-fund'], dry_run=args.dry_run, cwd=local_dir)
    run(['npm', 'run', 'build'], dry_run=args.dry_run, cwd=local_dir)


def resolve_install_spec(args: argparse.Namespace) -> tuple[list[str], Path | None]:
    """Resolve the pnpm spec `dsh plugin add` should receive."""
    if args.spec:
        return [args.spec], None
    if args.local_dir:
        local_dir = Path(args.local_dir).expanduser().resolve()
        build(local_dir, args)
        # `file:` copies into the profile node_modules: the checkout is not
        # referenced afterwards, so a /tmp checkout can be deleted.
        return [f'file:{local_dir}', '--ignore-scripts'], local_dir
    remote = repository_url()
    if remote is None:
        fail('no --spec / --local-dir given and package.json has no repository URL')
    return [remote], None


def install_plugin(args: argparse.Namespace) -> None:
    print(PATCH_NOTICE.format(patches=PLUGIN_DIR / 'patches'))
    spec, _local_dir = resolve_install_spec(args)
    log(f'add {package_name()} into profile {args.profile}')
    run([*dsh_command(), 'plugin', '--profile', args.profile, 'add', *spec], dry_run=args.dry_run)
    log(f'done; restart dsh {args.profile} to load {package_name()}')


def uninstall_plugin(args: argparse.Namespace) -> None:
    name = package_name()
    log(f'remove {name} from profile {args.profile}')
    run([*dsh_command(), 'plugin', '--profile', args.profile, 'remove', name], dry_run=args.dry_run)
    log('done')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['install', 'uninstall'])
    parser.add_argument('--spec', metavar='SPEC', help='pnpm spec for dsh plugin add (git url, npm name, link:/file: path)')
    parser.add_argument('--local-dir', metavar='DIR', help='build DIR then add file:<DIR>')
    parser.add_argument('--profile', default=os.environ.get('DSH_PROFILE', 'web'))
    parser.add_argument('--skip-build', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if args.action == 'install':
        install_plugin(args)
    else:
        uninstall_plugin(args)


if __name__ == '__main__':
    main()
