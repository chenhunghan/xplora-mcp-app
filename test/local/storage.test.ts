import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearFile, Store } from "../../src/local/storage.js";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storage-"));
  file = join(dir, "data.sqlite");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it("deletes a file that isn't a database any more", () => {
  writeFileSync(file, "not a database, but something private");
  expect(clearFile(file)).toBe(true);
  expect(existsSync(file)).toBe(false);
});

it("leaves the file as it is after any other error, and says what it was", () => {
  const store = new Store(file);
  store.put("one", "kept", "a");
  store.close();
  const full = vi.spyOn(Store.prototype, "clear").mockImplementation(() => {
    throw new Error("database or disk is full");
  });
  expect(() => clearFile(file)).toThrow("database or disk is full");
  full.mockRestore();
  const after = new Store(file);
  expect(after.get("one", "kept")).toBe("a");
  after.close();
});
