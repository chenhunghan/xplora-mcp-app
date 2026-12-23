import { build } from "esbuild";
import { expect, it } from "vitest";
import { options } from "../../scripts/build-local.mjs";

/** The files that end up in a build */
const files = async (o: Parameters<typeof build>[0]) => Object.keys((await build({ ...o, write: false, metafile: true })).metafile!.inputs);

it("neither version brings the other's parts along", async () => {
  const local = await files(options);
  expect(local).toContain("src/vault-do.ts");
  expect(local.filter((f) => f === "src/index.ts" || f.includes("workers-oauth-provider"))).toEqual([]);

  const worker = await files({ entryPoints: ["src/index.ts"], outdir: "dist", bundle: true, format: "esm", external: ["cloudflare:*", "node:*"], conditions: ["workerd", "worker"], loader: options.loader });
  expect(worker).toContain("src/vault-do.ts");
  expect(worker.filter((f) => f.startsWith("src/local/"))).toEqual([]);
});
