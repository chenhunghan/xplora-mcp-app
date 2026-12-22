/**
 * What a survey's report says about how the API behaves, without how many
 * there were or how long it took: comparable between the real account and the
 * emulator, and safe to keep in the repo. To renew observed.json:
 *
 *   npm run probe -- tools
 *   node test/emulator/facts.ts probe-tools-report.json > test/emulator/observed.json
 *
 * and the same with "more" and "again" for observed-more.json and observed-again.json.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NOT_FACTS = new Set(["at", "client", "app key", "account found", "sign-in", "token lasts, days", "refresh token", "requests signed with", "requests", "answer headers", "ms", "kilobytes", "count"]);

function fileType(hex: string): string {
  if (hex.startsWith("ffd8ff")) return "JPEG";
  if (hex.startsWith("2321414d52")) return "AMR";
  return hex.slice(8, 16) === "66747970" ? `ISO media, ${Buffer.from(hex.slice(16, 24), "hex").toString("latin1")}` : "unknown";
}

function fact(key: string, v: unknown): unknown {
  if (key === "startsWith") return fileType(String(v));
  if (key === "fresh position after, seconds") return typeof v === "number" ? "yes" : v;
  if (key === "payloadIs" || key === "calls by type/mode/detail") return Object.keys(v as object).sort();
  if (typeof v === "string" && / ×\d+$/.test(v)) return v.split(", ").map((k) => k.replace(/ ×\d+$/, "") || "empty text").filter((k) => k !== "undefined").sort().join(" or ");
  if (key === "start" && Number(v) > 1e9) return "an epoch time";
  // As the first report put it
  if (typeof v === "string" && v.startsWith("stopped: 0 new")) return "nothing was added";
  if (Array.isArray(v)) return v.map((x) => fact("", x));
  if (v && typeof v === "object") return facts(v as Record<string, unknown>);
  return v;
}

export function facts(report: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(report)
      .filter(([key]) => !NOT_FACTS.has(key) && !key.endsWith("sticker numbers in use"))
      .map(([key, v]): [string, unknown] => [key, fact(key, v)])
      .filter(([, v]) => v !== "")
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.stdout.write(`${JSON.stringify(facts(JSON.parse(readFileSync(process.argv[2]!, "utf8"))), null, 1)}\n`);
}
