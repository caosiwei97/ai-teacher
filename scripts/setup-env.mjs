#!/usr/bin/env node
import {
  constants,
  copyFileSync,
  lstatSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const root = resolve(import.meta.dirname, "..");
const envFile = resolve(root, ".env");
if (!lstatSync(envFile, { throwIfNoEntry: false })) {
  copyFileSync(resolve(root, ".env.example"), envFile, constants.COPYFILE_EXCL);
  console.log("已创建根目录 .env，请填写 API Key。");
}

const env = parseEnv(readFileSync(envFile, "utf8"));
if (
  Object.hasOwn(env, "NEXT_PUBLIC_API_URL") &&
  !Object.hasOwn(env, "VITE_API_URL")
) {
  console.warn(
    "请将根目录 .env 中的 NEXT_PUBLIC_API_URL 改为 VITE_API_URL，然后重启 Web。",
  );
}

for (const app of ["web", "server", "worker"]) {
  const file = resolve(root, "apps", app, ".env");
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    unlinkSync(file);
    console.log(`已移除旧软链 apps/${app}/.env`);
  }
}
