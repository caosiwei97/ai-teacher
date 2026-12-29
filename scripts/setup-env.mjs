#!/usr/bin/env node
import { constants, copyFileSync, lstatSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import {
  root,
  envPath as envFile,
  readEnv,
  warnApiConfig,
} from "./local-env.mjs";

if (!lstatSync(envFile, { throwIfNoEntry: false })) {
  copyFileSync(resolve(root, ".env.example"), envFile, constants.COPYFILE_EXCL);
  console.log("已创建根目录 .env，请填写 API Key。");
}

warnApiConfig(readEnv());

for (const app of ["web", "server", "worker"]) {
  const file = resolve(root, "apps", app, ".env");
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    unlinkSync(file);
    console.log(`已移除旧软链 apps/${app}/.env`);
  }
}
