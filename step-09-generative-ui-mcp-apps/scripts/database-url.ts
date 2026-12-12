import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/** Prefer an explicit environment variable; otherwise read the git-ignored local file. */
export async function readLocalSetting(name: string): Promise<string | undefined> {
  const fromEnvironment = process.env[name];
  if (fromEnvironment) return fromEnvironment;

  try {
    const contents = await readFile(resolve(process.cwd(), ".dev.vars"), "utf8");
    for (const rawLine of contents.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const separator = line.indexOf("=");
      if (separator < 1 || line.slice(0, separator).trim() !== name) continue;
      const value = line.slice(separator + 1).trim();
      return value.replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return undefined;
}

export async function requireLocalSetting(name: string): Promise<string> {
  const value = await readLocalSetting(name);
  if (!value) {
    throw new Error(`Set ${name} in the environment or in this step's .dev.vars file.`);
  }
  return value;
}
