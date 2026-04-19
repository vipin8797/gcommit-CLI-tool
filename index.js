#!/usr/bin/env node

import { execSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import chalk from "chalk";
import inquirer from "inquirer";

// ─── Config Setup ────────────────────────────────────────────────────────────

const CONFIG_PATH = path.join(os.homedir(), ".gcommitrc");

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return null;
  return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

async function setupConfig() {
  console.log(chalk.cyan("\n🔧 gcommit - First Time Setup\n"));
  const { apiKey } = await inquirer.prompt([
    {
      type: "password",
      name: "apiKey",
      message: "OpenRouter API Key daalo:",
      mask: "*",
    },
  ]);
  saveConfig({ apiKey });
  console.log(chalk.green("\n✅ Config save ho gayi! Ab gcommit use kar sakte ho.\n"));
  process.exit(0);
}

// ─── Git Helpers ──────────────────────────────────────────────────────────────

function getGitStatus() {
  try {
    return execSync("git status --short", { encoding: "utf-8" }).trim();
  } catch {
    console.log(chalk.red("\n❌ Ye koi git repo nahi hai!\n"));
    process.exit(1);
  }
}

function getGitDiff() {
  try {
    const unstaged = execSync("git diff", { encoding: "utf-8" }).trim();
    const staged = execSync("git diff --cached", { encoding: "utf-8" }).trim();
    return `${staged}\n${unstaged}`.trim();
  } catch {
    return "";
  }
}

function gitAdd(files) {
  execSync(`git add ${files.join(" ")}`);
  // Check karo kuch staged hua ya nahi
  const staged = execSync("git diff --cached --name-only", { encoding: "utf-8" }).trim();
  if (!staged) throw new Error("In files mein koi naya change nahi hai — already committed ya koi diff nahi");
}

function gitCommit(message) {
  // Multiline message ko multiple -m flags se handle karo (Git Bash safe)
  const lines = message.split("\n").filter(l => l.trim());
  const args = lines.map(l => `-m "${l.replace(/"/g, '\\"')}"`).join(" ");
  execSync(`git commit ${args}`);
}

// ─── OpenRouter Analysis ──────────────────────────────────────────────────────

async function analyzeWithAI(apiKey, status, diff) {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: "openrouter/free",
      messages: [
        {
          role: "user",
          content: `
Tu ek professional Git commit assistant hai.

Neeche git status aur diff diya hai. Tujhe:
1. Changes ko logically group karna hai (related changes ek saath)
2. Har group ke liye ek conventional commit message suggest karna hai

Conventional commit format: type(scope): description
Types: feat, fix, refactor, style, chore, docs, test, perf

Rules:
- Message clear aur professional ho
- Scope relevant ho (jaise auth, api, ui, config)
- Description lowercase, short (50 chars max)
- Agar ek hi logical group hai toh ek commit suggest kar
- Ek file ko sirf EK commit mein rakho, duplicate mat karo

IMPORTANT: Har file sirf ek baar suggest karo — same file multiple commits mein mat daalo.

ONLY valid JSON return kar, koi explanation nahi, koi markdown nahi.

Format:
[
  {
    "message": "feat(auth): add JWT token validation",
    "files": ["src/auth.js", "src/middleware.js"],
    "reason": "Dono files auth logic se related hain"
  }
]

Git Status:
${status}

Git Diff:
${diff.substring(0, 8000)}
          `
        }
      ]
    })
  });

  const data = await response.json();

  if (!data.choices || !data.choices[0]) {
    console.log(chalk.red("API Response:"), JSON.stringify(data, null, 2));
    throw new Error("API se response nahi aaya");
  }

  const rawText = data.choices[0].message.content.trim();
  const clean = rawText.replace(/```json|```/g, "").trim();
  return JSON.parse(clean);
}

// ─── Main Flow ────────────────────────────────────────────────────────────────

async function main() {
  if (process.argv.includes("--setup")) {
    await setupConfig();
    return;
  }

  let config = loadConfig();
  if (!config) {
    console.log(chalk.yellow("\n⚠️  Pehli baar setup karo:\n"));
    await setupConfig();
    return;
  }

  console.log(chalk.cyan("\n🔍 Changes analyze ho rahe hain...\n"));

  const status = getGitStatus();
  if (!status) {
    console.log(chalk.yellow("✨ Koi changes nahi hain commit karne ke liye!\n"));
    process.exit(0);
  }

  console.log(chalk.bold("📂 Changed Files:"));
  console.log(chalk.gray(status));
  console.log();

  const diff = getGitDiff();

  console.log(chalk.cyan("🤖 AI analyze kar raha hai...\n"));

  let commits;
  try {
    commits = await analyzeWithAI(config.apiKey, status, diff);
  } catch (err) {
    console.log(chalk.red("❌ API error:"), err.message);
    process.exit(1);
  }

  // Duplicate files remove karo — har file sirf pehle commit mein rahegi
  const seenFiles = new Set();
  commits = commits.map(commit => {
    const uniqueFiles = commit.files.filter(f => !seenFiles.has(f));
    uniqueFiles.forEach(f => seenFiles.add(f));
    return { ...commit, files: uniqueFiles };
  }).filter(commit => commit.files.length > 0);

  let commitsDone = 0;

  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i];

    console.log(chalk.bold.cyan(`\n📦 Commit ${i + 1} of ${commits.length}`));
    console.log(chalk.bold("Message : ") + chalk.green(commit.message));
    console.log(chalk.bold("Files   : ") + chalk.yellow(commit.files.join(", ")));
    console.log(chalk.bold("Reason  : ") + chalk.gray(commit.reason));
    console.log();

    const { action } = await inquirer.prompt([
      {
        type: "list",
        name: "action",
        message: "Is commit ke saath kya karna hai?",
        choices: [
          { name: "✅ Approve — commit karo", value: "approve" },
          { name: "✏️  Edit — message change karo", value: "edit" },
          { name: "⏭️  Skip — ye commit chhodo", value: "skip" },
        ],
      },
    ]);

    if (action === "skip") {
      console.log(chalk.gray("⏭️  Skipped.\n"));
      continue;
    }

    let finalMessage = commit.message;

    if (action === "edit") {
      const { newMessage } = await inquirer.prompt([
        {
          type: "input",
          name: "newMessage",
          message: "Naya commit message:",
          default: commit.message,
        },
      ]);
      finalMessage = newMessage;
    }

    const { extraContext } = await inquirer.prompt([
      {
        type: "input",
        name: "extraContext",
        message: "Koi extra note add karna hai? (Enter skip kare):",
      },
    ]);

    if (extraContext.trim()) {
      finalMessage = `${finalMessage}\n\n${extraContext.trim()}`;
    }

    try {
      gitAdd(commit.files);
      gitCommit(finalMessage);
      console.log(chalk.green(`\n✅ Committed: ${finalMessage.split("\n")[0]}\n`));
      commitsDone++;
    } catch (err) {
      console.log(chalk.yellow(`\n⚠️  Skipped: ${err.message}\n`));
    }
  }

  console.log(chalk.bold.green(`\n🎉 Done! ${commitsDone} commit(s) successfully kiye gaye.\n`));
}

main();