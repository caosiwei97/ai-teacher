#!/usr/bin/env node
// 文档-代码一致性检查（迭代 043）
// 用法: pnpm check:docs
// 退出码: 0 全部通过, 1 有不一致

import {
  readFileSync,
  readdirSync,
  existsSync,
  lstatSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { join, resolve, dirname, sep } from "node:path";

const ROOT = realpathSync(process.cwd());
const read = (p) => readFileSync(join(ROOT, p), "utf8");

const results = [];

// 检查 1: Prisma Schema ↔ 技术架构.md 数据模型
function checkPrisma() {
  const schema = read("packages/db/prisma/schema.prisma");
  const schemaModels = [...schema.matchAll(/^model (\w+)/gm)].map((m) => m[1]);

  const archDoc = read("docs/设计/技术架构.md");
  const prismaBlocks = [...archDoc.matchAll(/```prisma\n([\s\S]*?)```/g)]
    .map((m) => m[1])
    .join("\n");
  const docModels = [...prismaBlocks.matchAll(/^model (\w+)/gm)].map((m) => m[1]);

  const schemaSet = new Set(schemaModels);
  const docSet = new Set(docModels);
  const missingInDoc = [...schemaSet].filter((m) => !docSet.has(m));
  const missingInSchema = [...docSet].filter((m) => !schemaSet.has(m));

  return {
    name: "Prisma Schema ↔ 技术架构.md",
    passed: missingInDoc.length === 0 && missingInSchema.length === 0,
    message:
      missingInDoc.length === 0 && missingInSchema.length === 0
        ? `model 一致（${schemaModels.length} 个）`
        : `文档缺 model: [${missingInDoc.join(", ")}] / schema 缺: [${missingInSchema.join(", ")}]`,
  };
}

// 检查 2: .env.example ↔ 技术架构.md 环境变量
function checkEnv() {
  const envFile = read(".env.example");
  const envKeys = [...envFile.matchAll(/^(\w+)=/gm)].map((m) => m[1]);

  const archDoc = read("docs/设计/技术架构.md");
  const envSection = archDoc.split("## 8. 环境变量")[1]?.split(/\n## /)[0] ?? "";

  const missing = envKeys.filter((k) => !envSection.includes(k));
  return {
    name: ".env.example ↔ 技术架构.md 环境变量",
    passed: missing.length === 0,
    message:
      missing.length === 0
        ? `${envKeys.length} 个 KEY 一致`
        : `文档环境变量章节缺 KEY: [${missing.join(", ")}]`,
  };
}

// 检查 3: API 路由 ↔ API接口.md（端点存在性，弱检查）
function checkRoutes() {
  const routeFiles = readdirSync("apps/server/src/routes")
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.replace(".ts", ""));
  const apiDoc = read("docs/设计/API接口.md");
  const endpoints = [
    ...apiDoc.matchAll(/(?:POST|GET|PATCH|DELETE|PUT)\s+\/api\/\S+/g),
  ].map((m) => m[0].trim());

  return {
    name: "API 路由 ↔ API接口.md",
    passed: endpoints.length >= routeFiles.length,
    message:
      `routes 文件 ${routeFiles.length} 个 / 文档端点 ${endpoints.length} 个` +
      (endpoints.length >= routeFiles.length
        ? ""
        : ` ⚠️ 文档端点数少于路由文件数，可能漏文档`),
  };
}

// 检查 4: Agent 工具 ↔ Prompt设计.md
function checkTools() {
  const toolFiles = readdirSync("apps/worker/src/agent/tools")
    .filter(
      (f) =>
        f.endsWith(".ts") &&
        !f.endsWith(".test.ts") &&
        f !== "index.ts" &&
        f !== "create-tools.ts",
    )
    .map((f) => f.replace(".ts", ""));
  const promptDoc = read("docs/设计/Prompt设计.md");
  const promptLower = promptDoc.toLowerCase();

  const missing = toolFiles.filter((stem) => {
    const needle = stem.replace(/-/g, "").toLowerCase();
    return !promptLower.includes(needle);
  });
  return {
    name: "Agent 工具 ↔ Prompt设计.md",
    passed: missing.length === 0,
    message:
      missing.length === 0
        ? `${toolFiles.length} 个工具均已文档化`
        : `文档缺工具: [${missing.join(", ")}]`,
  };
}

// 检查 5: 端口表 README ↔ 技术架构.md
function checkPorts() {
  const extractPorts = (doc, marker) => {
    const section = doc.split(marker)[1]?.split(/\n## /)[0] ?? "";
    return new Set([...section.matchAll(/\|\s(\d{4,5})\s\|/g)].map((m) => m[1]));
  };
  const readmePorts = extractPorts(read("README.md"), "## 服务端口");
  const archPorts = extractPorts(read("docs/设计/技术架构.md"), "## 6. 服务端口");

  const missingInReadme = [...archPorts].filter((p) => !readmePorts.has(p));
  const missingInArch = [...readmePorts].filter((p) => !archPorts.has(p));
  return {
    name: "端口表 README ↔ 技术架构.md",
    passed: missingInReadme.length === 0 && missingInArch.length === 0,
    message:
      missingInReadme.length === 0 && missingInArch.length === 0
        ? `端口一致（${readmePorts.size} 个）`
        : `README 缺: [${missingInReadme.join(", ")}] / 技术架构缺: [${missingInArch.join(", ")}]`,
  };
}

// 检查 6: AGENTS.md 索引的 references 文件存在性
function checkReferencesExist() {
  const agentsMd = read("AGENTS.md");
  const refs = [
    ...agentsMd.matchAll(/`\.agents\/references\/([^`]+\.md)`/g),
  ].map((m) => m[1]);
  const unlisted = readdirSync(join(ROOT, ".agents/references")).filter(
    (file) => file.endsWith(".md") && !refs.includes(file),
  );
  const missing = refs.filter(
    (r) => !existsSync(join(ROOT, ".agents/references", r)),
  );
  const passed = refs.length > 0 && !missing.length && !unlisted.length;
  return {
    name: "AGENTS.md 索引的 references 文件存在性",
    passed,
    message:
      passed
        ? `${refs.length} 个 references 文件均存在`
        : `缺失: [${missing.join(", ")}]，未索引: [${unlisted.join(", ")}]`,
  };
}

// 只检查 Skill 使用的顶层文本字段，兼容单行和缩进的多行说明。
function hasSkillText(header, key) {
  const lines = header.split(/\r?\n/);
  const index = lines.findIndex((line) => line.startsWith(key + ":"));
  if (index < 0) return false;
  const value = lines[index].slice(key.length + 1).replace(/(?:^|\s)#.*$/, "").trim();
  if (/^[>|][+-]?\d?$/.test(value)) {
    for (const line of lines.slice(index + 1)) {
      if (!line.trim()) continue;
      return /^ +\S/.test(line);
    }
    return false;
  }
  if (/^["']/.test(value)) {
    return value.endsWith(value[0]) && !!value.slice(1, -1).trim();
  }
  return !/^(?:null|~|\[\]|\{\})?$/i.test(value);
}

function* skillLinks(body) {
  let fence;
  for (const line of body.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) continue;
    const text = line.replace(/(\x60+).*?\1/g, "");
    const definition = text.match(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>]*)>|(\S+))/);
    if (definition) yield definition[1] ?? definition[2];
    for (const match of text.matchAll(/\]\(\s*(?:<([^>]*)>|((?:[^\s()]|\([^()]*\))*))/g)) {
      yield match[1] ?? match[2];
    }
  }
}

function checkSkillFile(file, errors) {
  const source = read(file);
  const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(source);
  if (header?.index !== 0) {
    errors.push(file + " 缺少 frontmatter（name、description）");
    return;
  }
  for (const key of ["name", "description"]) {
    if (!hasSkillText(header[1], key)) {
      errors.push(file + " 缺少非空字段 " + key);
    }
  }

  for (const url of skillLinks(source.slice(header[0].length))) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(url)) continue;
    const path = url.split(/[?#]/, 1)[0];
    if (!path) {
      errors.push(file + " 链接路径为空");
      continue;
    }
    try {
      const target = realpathSync(
        resolve(dirname(file), decodeURIComponent(path)),
      );
      if (target === ROOT || target.startsWith(ROOT + sep)) continue;
    } catch {
      // 路径不存在或 URL 编码无效时，报告原始链接。
    }
    errors.push(file + " 链接无效或超出仓库范围 " + url);
  }
}

function checkSkills() {
  const errors = [];
  const root = ".agents/skills";
  const alias = ".claude/skills";
  const skills = lstatSync(root, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(root, { withFileTypes: true }).filter((entry) =>
        entry.isDirectory(),
      )
    : [];
  if (!skills.length) errors.push(root + " 下缺少 Skill");
  for (const skill of skills) {
    const file = join(root, skill.name, "SKILL.md");
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      checkSkillFile(file, errors);
    } else {
      errors.push("缺少文件 " + file);
    }
  }

  const link = lstatSync(alias, { throwIfNoEntry: false });
  if (
    link &&
    (!link.isSymbolicLink() ||
      readlinkSync(alias) !== "../.agents/skills" ||
      !existsSync(alias) ||
      realpathSync(alias) !== join(ROOT, root))
  ) {
    errors.push(alias + " 必须是指向 ../.agents/skills 的有效相对软链");
  }
  const refs = [...read("AGENTS.md").matchAll(
    /\.agents\/skills\/[^\s'"\x60<>]+?\/SKILL\.md/g,
  )];
  if (!refs.length) errors.push("AGENTS.md 缺少 Skill 入口");
  for (const [file] of refs) {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      errors.push("AGENTS.md 引用缺失 " + file);
    }
  }
  return {
    name: "Skill 元数据、链接与入口",
    passed: !errors.length,
    message: errors.join("，") || skills.length + " 个 Skill 检查通过",
  };
}

results.push(checkPrisma());
results.push(checkEnv());
results.push(checkRoutes());
results.push(checkTools());
results.push(checkPorts());
results.push(checkReferencesExist());
results.push(checkSkills());

console.log("\n📄 文档-代码一致性检查\n");
for (const r of results) {
  console.log(`${r.passed ? "✅" : "❌"} ${r.name}`);
  console.log(`   ${r.message}\n`);
}

const failed = results.filter((r) => !r.passed);
if (failed.length > 0) {
  console.log(`❌ ${failed.length} 项检查未通过\n`);
  process.exit(1);
}
console.log("✅ 全部检查通过\n");
