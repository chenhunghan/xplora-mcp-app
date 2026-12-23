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
    const [release, pack, npm] = read(workflow).split(/^  (?:package|npm|registry):$/m) as [string, string, string];
    for (const job of [pack, npm]) expect(job).toContain("if: github.repository == 'chenhunghan/xplora-mcp-app' && needs.release-please.outputs.release_created == 'true'");
    expect(pack).toContain("ref: ${{ needs.release-please.outputs.tag_name }}");
    expect(npm).toMatch(/permissions:\n {6}id-token: write\n {4}steps:/);
    // Whatever runs there could publish too
    expect(release + pack).not.toContain("id-token");
    expect(npm).not.toMatch(/checkout|npm (ci|install|run|pack)|npx/);
    expect(read(workflow).replace("secrets.GITHUB_TOKEN", "")).not.toMatch(/secrets\.|NODE_AUTH_TOKEN/);
  });

  it.skipIf(!existsSync(workflow))("tells the MCP registry about a release, and runs nothing there but its tool", () => {
    const registry = read(workflow).split(/^  registry:$/m)[1]!;
    expect(registry).toContain("needs: [release-please, npm]");
    expect(registry).toContain("if: github.repository == 'chenhunghan/xplora-mcp-app' && needs.release-please.outputs.release_created == 'true'");
    expect(registry).toContain("ref: ${{ needs.release-please.outputs.tag_name }}");
    expect(registry).toMatch(/permissions:\n {6}contents: read\n {6}id-token: write\n {4}steps:/);
    expect(registry).toMatch(/\b[0-9a-f]{64} .*sha256sum --check/);
    expect(registry).not.toMatch(/secrets\.|\bnpx\b|\bnpm (ci|install|run|publish)/);
  });
});

describe("server.json, for the MCP registry", () => {
  const server = JSON.parse(read("server.json"));
  const config = JSON.parse(read("release-please-config.json"));
  const pkg = JSON.parse(read("package.json"));

  it("names the npm package, which names it back", () => {
    expect(server.name).toBe(`io.github.chenhunghan/${pkg.name}`);
    expect(pkg.mcpName).toBe(server.name);
    expect(server.packages).toEqual([
      { registryType: "npm", identifier: pkg.name, version: pkg.version, transport: { type: "stdio" } },
    ]);
  });

  it("gets every release's version", () => {
    expect(server.version).toBe(pkg.version);
    expect(config.packages["."]["extra-files"]).toEqual(
      ["$.version", "$.packages[0].version"].map((jsonpath) => ({ type: "json", path: "server.json", jsonpath })),
    );
  });

  // An address would look like a server that anyone can connect to
  it("says that it's unofficial and run by each person, and gives no address", () => {
    expect(server.description).toMatch(/^Unofficial: .*You run it yourself\.$/);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.remotes).toBeUndefined();
  });
});
