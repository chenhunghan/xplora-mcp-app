/** Builds the command for the owner's own computer (src/local/): two files with everything they need, so installing it brings nothing else along, and their libraries' licences. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { build, type BuildOptions } from "esbuild";

export const options = {
  entryPoints: ["src/local/index.ts", "src/local/daemon.ts"],
  outdir: "dist/local",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22.18",
  alias: { "cloudflare:workers": "./src/local/cloudflare.ts" },
  // As wrangler imports them (wrangler.jsonc)
  loader: { ".html": "text", ".md": "text", ".yml": "text" },
  banner: { js: "#!/usr/bin/env node" },
  logLevel: "warning",
} satisfies BuildOptions;

if (import.meta.main) {
  const { metafile } = await build({ ...options, metafile: true });
  // Their licences ask for a copy wherever the code goes
  const used = Object.values(metafile.outputs).flatMap((o) => Object.entries(o.inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput && /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1]) || []));
  const licences = [...new Set(used)].sort().map((folder) => {
    const file = readdirSync(folder).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${folder} has no licence file`);
    return `${folder.slice(folder.lastIndexOf("node_modules/") + "node_modules/".length)}\n\n${readFileSync(`${folder}/${file}`, "utf8").trim()}\n`;
  });
  writeFileSync(`${options.outdir}/LICENSES.txt`, `daemon.js contains these libraries.\n\n${licences.join(`\n${"-".repeat(72)}\n\n`)}`);
}
