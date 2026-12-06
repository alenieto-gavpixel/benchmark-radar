import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareDataDirectory } from "./data-directory";

let temporaryDirectory: string | undefined;

afterEach(() => {
  if (temporaryDirectory) {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

describe("persistent data directory", () => {
  it("uses DATA_DIR and creates the directory when it is missing", () => {
    temporaryDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "wat-data-directory-"),
    );
    const configuredDirectory = path.join(
      temporaryDirectory,
      "persistent",
      "data",
    );

    expect(prepareDataDirectory(configuredDirectory)).toBe(
      configuredDirectory,
    );
    expect(fs.statSync(configuredDirectory).isDirectory()).toBe(true);
  });

  it("keeps the local data folder as the default", () => {
    temporaryDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "wat-data-directory-"),
    );
    const workingDirectory = path.join(temporaryDirectory, "workspace");

    expect(prepareDataDirectory(undefined, workingDirectory)).toBe(
      path.join(workingDirectory, "data"),
    );
    expect(fs.statSync(path.join(workingDirectory, "data")).isDirectory()).toBe(
      true,
    );
  });
});
