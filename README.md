# gitprune

> Clean up local Git branches that have been merged or deleted on remote.

[![npm version](https://img.shields.io/npm/v/gitprune-cli.svg)](https://www.npmjs.com/package/gitprune-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D16-brightgreen)](https://nodejs.org)

---

## Install

```bash
npm install -g gitprune-cli
```

Or use it without installing via `npx`:

```bash
npx gitprune-cli
```

---

## Usage

### Interactive mode (default)

Run inside any Git repository:

```bash
gitprune
```

gitprune will fetch and prune remote refs, then list all stale branches (merged or whose remote tracking branch is gone). It asks for confirmation before deleting each one:

```
  gitprune v1.0.0
  ─────────────────────────────────────────

  Current branch: main
  Main branch:    main
  Mode:           interactive

  Fetching and pruning remote refs...

  Scanning for stale branches...

  Found 3 stale branches:

  Branch              Status    Hash       Last Commit          Message
  ──────────────────────────────────────────────────────────────────────────
  feature/old-login   merged    a1b2c3d    3 days ago           Add OAuth login page
  fix/typo-readme     merged    d4e5f6a    1 week ago           Fix typo in README
  wip/experiment      gone      9b8c7d6    2 weeks ago          WIP: testing ideas

  Protected (never deleted): main, master, develop, dev

  Delete feature/old-login (merged)? (y/N) y
  ✔ Deleted feature/old-login
  Delete fix/typo-readme (merged)? (y/N) y
  ✔ Deleted fix/typo-readme
  Delete wip/experiment (gone)? (y/N) n
  Skipped wip/experiment

  ─────────────────────────────────────────
  Done! Deleted 2 branches.
  Skipped: wip/experiment
```

### Dry run (preview only)

See what would be deleted without actually deleting anything:

```bash
gitprune --dry-run
```

### Auto mode (delete all)

Delete all stale branches without prompting:

```bash
gitprune --all
```

### Specify the main branch

If your main branch is not `main` or `master`:

```bash
gitprune --main trunk
```

### Also remove remote-tracking refs

Remove local remote-tracking refs (e.g. `origin/my-branch`) in addition to local branches. This does **not** push anything to the remote server:

```bash
gitprune --include-remote
```

### Force delete

Use `git branch -D` instead of `-d` (allows deleting unmerged branches):

```bash
gitprune --force
```

---

## Options

| Flag                    | Alias | Description                                                        | Default       |
| ----------------------- | ----- | ------------------------------------------------------------------ | ------------- |
| `--all`                 | `-a`  | Delete all stale branches without prompting                        | `false`       |
| `--dry-run`             | `-d`  | Show what would be deleted without making any changes              | `false`       |
| `--main <branch>`       | `-m`  | Specify the main branch name                                       | auto-detect   |
| `--include-remote`      | `-r`  | Also remove local remote-tracking refs (does not push to remote)   | `false`       |
| `--force`               | `-f`  | Force delete with `git branch -D` instead of `-d`                  | `false`       |
| `--version`             |       | Print the version number                                           |               |
| `--help`                |       | Show help                                                          |               |

---

## Protected Branches

The following branches are **never deleted**, regardless of any flags:

| Branch    | Reason                          |
| --------- | ------------------------------- |
| `main`    | Common default branch name      |
| `master`  | Legacy default branch name      |
| `develop` | Common long-lived branch        |
| `dev`     | Common long-lived branch alias  |

Additionally, the **currently checked-out branch** is always protected.

---

## How It Works

1. **Fetch & prune** — runs `git fetch --prune` to sync remote state.
2. **Detect merged branches** — runs `git branch --merged <main>` to find branches fully merged into the main branch.
3. **Detect gone branches** — parses `git branch -vv` to find branches whose remote tracking branch no longer exists (`[origin/...: gone]`).
4. **Show & confirm** — displays branch info (status, commit hash, last commit date, message) and prompts for confirmation in interactive mode.
5. **Delete** — runs `git branch -d` (or `-D` with `--force`) for each confirmed branch.

---

## Requirements

- Node.js >= 16
- Git (available in `PATH`)

---

## License

MIT — see [LICENSE](./LICENSE)

## Author

[Kurai-D](https://github.com/Kurai-D)
