/**
 * The EISDIR trap: standing the stack up from a worktree without `deploy/secrets/` made Docker create
 * `secrets/sui.key` as a directory, and the API died on `EISDIR: illegal operation on a directory, read`.
 * The startup assertion has to say which path, why it is a directory, and what fixes it.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SecretFileError, assertRegularSecretFile } from "../src/startup/secret-files.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mainspring-secret-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const catchError = (fn: () => void): SecretFileError => {
  try {
    fn();
  } catch (error) {
    return error as SecretFileError;
  }
  throw new Error("expected the assertion to fail");
};

describe("secret file assertion", () => {
  it("accepts a regular key file", () => {
    const path = join(dir, "sui.key");
    writeFileSync(path, "suiprivkey1…", { mode: 0o400 });
    expect(() => assertRegularSecretFile(path, { envVar: "SUI_KEY_FILE", purpose: "Sui writer key" })).not.toThrow();
  });

  it("accepts a symlink to a regular key file", () => {
    const target = join(dir, "real.key");
    writeFileSync(target, "suiprivkey1…");
    const link = join(dir, "sui.key");
    symlinkSync(target, link);
    expect(() => assertRegularSecretFile(link, { envVar: "SUI_KEY_FILE", purpose: "Sui writer key" })).not.toThrow();
  });

  it("fails on a directory and names the path, the cause and the fix", () => {
    const path = join(dir, "sui.key");
    mkdirSync(path);
    const error = catchError(() =>
      assertRegularSecretFile(path, { envVar: "SUI_KEY_FILE", purpose: "Sui writer key" }),
    );
    expect(error).toBeInstanceOf(SecretFileError);
    expect(error.path).toBe(path);
    expect(error.message).toContain(path);
    expect(error.message).toContain("SUI_KEY_FILE");
    expect(error.message).toContain("is a directory, not a file");
    expect(error.message).toContain("Docker creates an empty directory at a bind-mount target");
    expect(error.fix).toContain("deploy/secrets/sui.key");
  });

  it("fails on a missing file, naming the path and the variable that pointed at it", () => {
    const path = join(dir, "absent.key");
    const error = catchError(() =>
      assertRegularSecretFile(path, { envVar: "/run/secrets/sui.key (SUI_KEY_FILE)", purpose: "Sui writer key" }),
    );
    expect(error.message).toContain("missing secret file");
    expect(error.message).toContain(path);
    expect(error.fix).toContain("install -m 0400");
  });

  it("guards any secret path, not just the Sui key", () => {
    const path = join(dir, "keys.json");
    mkdirSync(path);
    const error = catchError(() =>
      assertRegularSecretFile(path, { envVar: "DATA_DIR/keys.json", purpose: "party addresses" }),
    );
    expect(error.message).toContain("DATA_DIR/keys.json");
    expect(error.message).toContain("party addresses");
  });
});
