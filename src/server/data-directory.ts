import fs from "node:fs";
import path from "node:path";

export function prepareDataDirectory(
  configuredDirectory = process.env.DATA_DIR,
  workingDirectory = process.cwd(),
): string {
  const dataDirectory = configuredDirectory
    ? path.resolve(workingDirectory, configuredDirectory)
    : path.join(workingDirectory, "data");

  fs.mkdirSync(dataDirectory, { recursive: true });
  return dataDirectory;
}
