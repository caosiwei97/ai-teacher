import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

export function loadRootEnv(
  directory = root,
  processEnv?: Record<string, string>,
) {
  const { error } = config({
    path: resolve(directory, ".env"),
    override: false,
    processEnv,
    quiet: true,
  });
  if (error && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

loadRootEnv();
