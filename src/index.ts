#!/usr/bin/env node

import { execSync } from "node:child_process";
import * as readline from "node:readline";
import { createInterface } from "node:readline";
import { program } from "commander";
import chalk from "chalk";

// ─── Types ────────────────────────────────────────────────────────────────────

interface BranchInfo {
  name: string;
  reason: "merged" | "gone";
  lastCommitDate: string;
  lastCommitHash: string;
  lastCommitMessage: string;
}

interface Options {
  all: boolean;
  dryRun: boolean;
  main?: string;
  includeRemote: boolean;
  force: boolean;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROTECTED_BRANCHES = new Set(["main", "master", "develop", "dev"]);

// ─── Git helpers ──────────────────────────────────────────────────────────────

function run(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, {
      cwd: cwd ?? process.cwd(),
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (err: unknown) {
    if (err instanceof Error && "stdout" in err) {
      return ((err as NodeJS.ErrnoException & { stdout: string }).stdout ?? "").trim();
    }
    return "";
  }
}

function runOrThrow(cmd: string): string {
  return execSync(cmd, {
    cwd: process.cwd(),
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

function isGitRepo(): boolean {
  try {
    runOrThrow("git rev-parse --is-inside-work-tree");
    return true;
  } catch {
    return false;
  }
}

function getCurrentBranch(): string {
  return run("git rev-parse --abbrev-ref HEAD");
}

function detectMainBranch(): string {
  // Try to detect from remote HEAD
  const remoteHead = run("git symbolic-ref refs/remotes/origin/HEAD --short");
  if (remoteHead) {
    const match = remoteHead.match(/^origin\/(.+)$/);
    if (match) return match[1];
  }

  // Check locally
  for (const candidate of ["main", "master"]) {
    const exists = run(`git branch --list ${candidate}`);
    if (exists) return candidate;
  }

  return "main";
}

function fetchAndPrune(): void {
  console.log(chalk.dim("  Fetching and pruning remote refs..."));
  try {
    execSync("git fetch --prune --quiet", {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    console.log(chalk.yellow("  Warning: git fetch failed (no remote or no network). Continuing with local data."));
  }
}

function getBranchCommitInfo(branch: string): Pick<BranchInfo, "lastCommitDate" | "lastCommitHash" | "lastCommitMessage"> {
  const info = run(`git log -1 --format="%H|%ar|%s" "refs/heads/${branch}"`);
  if (!info) {
    return { lastCommitDate: "unknown", lastCommitHash: "unknown", lastCommitMessage: "" };
  }
  const [hash, date, ...msgParts] = info.split("|");
  return {
    lastCommitHash: (hash ?? "").slice(0, 7),
    lastCommitDate: date ?? "unknown",
    lastCommitMessage: msgParts.join("|"),
  };
}

// ─── Branch detection ─────────────────────────────────────────────────────────

function getMergedBranches(mainBranch: string, currentBranch: string): string[] {
  const output = run(`git branch --merged "${mainBranch}"`);
  return output
    .split("\n")
    .map((b) => b.replace(/^\*?\s+/, "").trim())
    .filter((b) => b.length > 0)
    .filter((b) => b !== mainBranch)
    .filter((b) => b !== currentBranch)
    .filter((b) => !PROTECTED_BRANCHES.has(b));
}

function getGoneBranches(currentBranch: string): string[] {
  // `git branch -vv` shows "[origin/foo: gone]" for branches whose remote is deleted
  const output = run("git branch -vv");
  const gone: string[] = [];

  for (const line of output.split("\n")) {
    const isCurrent = line.startsWith("*");
    const name = line.replace(/^\*?\s+/, "").split(/\s+/)[0] ?? "";
    if (!name) continue;
    if (isCurrent) continue;
    if (name === currentBranch) continue;
    if (PROTECTED_BRANCHES.has(name)) continue;
    if (line.includes(": gone]")) {
      gone.push(name);
    }
  }

  return gone;
}

function collectBranches(mainBranch: string, currentBranch: string): BranchInfo[] {
  const mergedSet = new Set(getMergedBranches(mainBranch, currentBranch));
  const goneSet = new Set(getGoneBranches(currentBranch));

  // Combine, label with reason (merged takes precedence if both)
  const allNames = new Set([...mergedSet, ...goneSet]);
  const branches: BranchInfo[] = [];

  for (const name of allNames) {
    const reason: BranchInfo["reason"] = mergedSet.has(name) ? "merged" : "gone";
    const commitInfo = getBranchCommitInfo(name);
    branches.push({ name, reason, ...commitInfo });
  }

  // Sort by last commit date (most recent first, parsed as "ago" strings are tricky, sort by name as fallback)
  branches.sort((a, b) => a.name.localeCompare(b.name));
  return branches;
}

// ─── Display helpers ──────────────────────────────────────────────────────────

function formatReason(reason: BranchInfo["reason"]): string {
  if (reason === "merged") return chalk.green("merged");
  return chalk.yellow("gone");
}

function printBranchTable(branches: BranchInfo[]): void {
  if (branches.length === 0) return;

  const maxNameLen = Math.max(...branches.map((b) => b.name.length), 10);

  console.log(
    chalk.bold(
      `  ${"Branch".padEnd(maxNameLen + 2)}${"Status".padEnd(10)}${"Hash".padEnd(10)}${"Last Commit".padEnd(20)}Message`
    )
  );
  console.log(chalk.dim("  " + "─".repeat(maxNameLen + 2 + 10 + 10 + 20 + 30)));

  for (const b of branches) {
    const name = chalk.cyan(b.name.padEnd(maxNameLen + 2));
    const reason = formatReason(b.reason).padEnd(b.reason === "merged" ? 16 : 17); // chalk adds escape bytes
    const hash = chalk.dim(b.lastCommitHash.padEnd(10));
    const date = chalk.dim(b.lastCommitDate.padEnd(20));
    const msg = chalk.white(b.lastCommitMessage.slice(0, 50));
    console.log(`  ${name}${reason}${hash}${date}${msg}`);
  }
}

// ─── Delete logic ─────────────────────────────────────────────────────────────

function deleteBranch(branch: string, force: boolean, includeRemote: boolean, dryRun: boolean): boolean {
  const flag = force ? "-D" : "-d";

  if (dryRun) {
    console.log(chalk.dim(`  [dry-run] Would delete branch: ${branch}`));
    if (includeRemote) {
      console.log(chalk.dim(`  [dry-run] Would remove remote-tracking ref for: ${branch}`));
    }
    return true;
  }

  try {
    run(`git branch ${flag} "${branch}"`);
    if (includeRemote) {
      // Remove remote tracking ref (does not delete the branch on the remote server)
      run(`git branch -dr "origin/${branch}"`);
    }
    return true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(chalk.red(`  Error deleting ${branch}: ${msg}`));
    return false;
  }
}

// ─── Interactive mode ─────────────────────────────────────────────────────────

async function askUser(question: string): Promise<boolean> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === "y");
    });
  });
}

async function interactiveDelete(
  branches: BranchInfo[],
  opts: Options
): Promise<{ deleted: string[]; skipped: string[] }> {
  const deleted: string[] = [];
  const skipped: string[] = [];

  for (const branch of branches) {
    const reasonLabel = formatReason(branch.reason);
    const prompt = `  Delete ${chalk.cyan(branch.name)} (${reasonLabel}${chalk.reset("")})? ${chalk.dim("(y/N)")} `;
    const confirmed = await askUser(prompt);

    if (confirmed) {
      const ok = deleteBranch(branch.name, opts.force, opts.includeRemote, opts.dryRun);
      if (ok) {
        deleted.push(branch.name);
        if (!opts.dryRun) {
          console.log(chalk.green(`  ✔ Deleted ${branch.name}`));
        }
      } else {
        skipped.push(branch.name);
      }
    } else {
      skipped.push(branch.name);
      console.log(chalk.dim(`  Skipped ${branch.name}`));
    }
  }

  return { deleted, skipped };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  program
    .name("gitprune")
    .description("Clean up local Git branches that have been merged or deleted on remote")
    .version("1.0.0")
    .option("-a, --all", "delete all stale branches without asking", false)
    .option("-d, --dry-run", "show what would be deleted without actually deleting", false)
    .option("-m, --main <branch>", "specify the main branch name (default: auto-detect)")
    .option("-r, --include-remote", "also remove remote-tracking refs (does not push to remote)", false)
    .option("-f, --force", "use git branch -D instead of -d (force delete unmerged branches)", false)
    .parse(process.argv);

  const opts = program.opts<Options>();

  // Header
  console.log();
  console.log(chalk.bold.blue("  gitprune") + chalk.dim(" v1.0.0"));
  console.log(chalk.dim("  ─────────────────────────────────────────"));
  console.log();

  // Validate git repo
  if (!isGitRepo()) {
    console.error(chalk.red("  Error: Not a git repository (or any of the parent directories)."));
    process.exit(1);
  }

  const currentBranch = getCurrentBranch();

  if (currentBranch === "HEAD") {
    console.error(chalk.red("  Error: Detached HEAD state. Please checkout a branch first."));
    process.exit(1);
  }

  const mainBranch = opts.main ?? detectMainBranch();

  console.log(`  Current branch: ${chalk.cyan(currentBranch)}`);
  console.log(`  Main branch:    ${chalk.cyan(mainBranch)}`);
  if (opts.dryRun) {
    console.log(`  Mode:           ${chalk.yellow("dry-run")} (no branches will be deleted)`);
  } else if (opts.all) {
    console.log(`  Mode:           ${chalk.red("auto")} (deleting all stale branches)`);
  } else {
    console.log(`  Mode:           ${chalk.green("interactive")}`);
  }
  console.log();

  // Fetch & prune
  fetchAndPrune();
  console.log();

  // Collect stale branches
  console.log(chalk.dim("  Scanning for stale branches..."));
  const branches = collectBranches(mainBranch, currentBranch);

  if (branches.length === 0) {
    console.log(chalk.green("  No stale branches found. Your repo is clean!"));
    console.log();
    process.exit(0);
  }

  // Display table
  console.log(
    `  Found ${chalk.bold(String(branches.length))} stale branch${branches.length === 1 ? "" : "es"}:\n`
  );
  printBranchTable(branches);
  console.log();

  // Protected branches notice
  if (PROTECTED_BRANCHES.size > 0) {
    console.log(
      chalk.dim(`  Protected (never deleted): ${[...PROTECTED_BRANCHES].join(", ")}`)
    );
    console.log();
  }

  let deleted: string[] = [];
  let skipped: string[] = [];

  if (opts.dryRun) {
    // Dry run — just show what would be deleted
    for (const branch of branches) {
      deleteBranch(branch.name, opts.force, opts.includeRemote, true);
    }
    deleted = branches.map((b) => b.name);
  } else if (opts.all) {
    // Auto mode — delete all without asking
    console.log(chalk.bold("  Deleting all stale branches..."));
    console.log();
    for (const branch of branches) {
      const ok = deleteBranch(branch.name, opts.force, opts.includeRemote, false);
      if (ok) {
        deleted.push(branch.name);
        console.log(chalk.green(`  ✔ Deleted ${branch.name}`));
      } else {
        skipped.push(branch.name);
      }
    }
  } else {
    // Interactive mode
    const result = await interactiveDelete(branches, opts);
    deleted = result.deleted;
    skipped = result.skipped;
  }

  // Summary
  console.log();
  console.log(chalk.dim("  ─────────────────────────────────────────"));

  if (opts.dryRun) {
    console.log(
      `  ${chalk.yellow("Dry run complete.")} ${deleted.length} branch${deleted.length === 1 ? "" : "es"} would be deleted.`
    );
  } else {
    if (deleted.length > 0) {
      console.log(
        `  ${chalk.green("Done!")} Deleted ${chalk.bold(String(deleted.length))} branch${deleted.length === 1 ? "" : "es"}.`
      );
    }
    if (skipped.length > 0) {
      console.log(chalk.dim(`  Skipped: ${skipped.join(", ")}`));
    }
    if (deleted.length === 0 && skipped.length > 0) {
      console.log(chalk.dim("  No branches were deleted."));
    }
  }

  console.log();
}

main().catch((err: unknown) => {
  if (err instanceof Error) {
    console.error(chalk.red(`\n  Fatal error: ${err.message}`));
  } else {
    console.error(chalk.red("\n  An unexpected error occurred."));
  }
  process.exit(1);
});
