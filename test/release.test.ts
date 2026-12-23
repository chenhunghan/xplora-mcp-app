import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("release-please", () => {
  const config = JSON.parse(read("release-please-config.json"));
  const manifest = JSON.parse(read(".release-please-manifest.json"));
  const pkg = JSON.parse(read("package.json"));

  it("releases the node package at the root", () => {
    expect(config["release-type"]).toBe("node");
    expect(Object.keys(config.packages)).toEqual(["."]);
  });

  it("tags xplora-mcp-app-vX.Y.Z, which the updater downloads", () => {
    // The tag is "<package name>-v<version>"
    expect(pkg.name).toBe("xplora-mcp-app");
    expect(config["include-component-in-tag"]).not.toBe(false);
    expect(read("docs/update-xplora-mcp-app.yml")).toContain(`refs/tags/${pkg.name}-v$1`);
  });

  it("starts from package.json's version", () => {
    expect(manifest).toEqual({ ".": pkg.version });
  });

  // GitHub refuses workflow files from tokens without the workflow scope,
  // so a person adds this file; the check runs once it's there.
  const workflow = ".github/workflows/release-please.yml";
  it.skipIf(!existsSync(workflow))("runs only upstream", () => {
    expect(read(workflow)).toContain(
      "if: github.repository == 'chenhunghan/xplora-mcp-app'",
    );
  });

  it.skipIf(!existsSync(workflow))("publishes to npm only upstream and only a release, without a stored token", () => {
    const [release, pack, npm] = read(workflow).split(/^  (?:package|npm):$/m) as [string, string, string];
    for (const job of [pack, npm]) expect(job).toContain("if: github.repository == 'chenhunghan/xplora-mcp-app' && needs.release-please.outputs.release_created == 'true'");
    expect(pack).toContain("ref: ${{ needs.release-please.outputs.tag_name }}");
    expect(npm).toMatch(/permissions:\n {6}id-token: write\n {4}steps:/);
    // Whatever runs there could publish too
    expect(release + pack).not.toContain("id-token");
    expect(npm).not.toMatch(/checkout|npm (ci|install|run|pack)|npx/);
    expect(read(workflow).replace("secrets.GITHUB_TOKEN", "")).not.toMatch(/secrets\.|NODE_AUTH_TOKEN/);
  });
});
