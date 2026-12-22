import { describe, expect, it } from "vitest";
import { survey, type Place, type Reply } from "../scripts/survey.mts";
import { OPERATIONS } from "../src/xplora/operations.js";
import { XploraApi } from "../src/xplora/api.js";
import { facts } from "./emulator/facts.js";
import observed from "./emulator/observed.json" with { type: "json" };
import observedAgain from "./emulator/observed-again.json" with { type: "json" };
import observedMore from "./emulator/observed-more.json" with { type: "json" };
import { TIME_ZONE, XploraEmulator } from "./emulator/xplora.js";
import { login } from "./support/family.js";

/** A Tuesday, 16:00 in Helsinki: nothing the family did an hour ago was yesterday */
const START = Date.UTC(2026, 11, 22, 14);

const PLACE: Place = { lat: "60.171", lng: "24.941", address: "Railway Square 1" };

async function run(part?: "tools" | "more" | Place): Promise<{ report: Record<string, unknown>; xplora: XploraEmulator }> {
  const clock = { now: START };
  const now = () => clock.now;
  const xplora = new XploraEmulator(now);
  const session = await new XploraApi(xplora.fetcher, now).signIn(login());
  const report: Record<string, unknown> = {};
  const io: Parameters<typeof survey>[0] = {
    auth: `Bearer ${session.token}:27ed7670379511eab4a0f367f8eb1312`,
    timeZone: TIME_ZONE,
    now,
    wait: async (ms) => void (clock.now += ms),
    yes: async () => true,
    done: async (_instruction, what) => xplora.ring(xplora.kids.at(-1)!, what === "was rung by the child"),
    record: (label, _short, value) => void (report[label] = value),
    heading: () => undefined,
    saveSchema: () => expect.unreachable("the real one gives no schema"),
    gql: async (auth, operationName, query, variables = {}): Promise<Reply> => {
      const res = await xplora.fetcher("", { headers: { "h-backdoor-authorization": auth }, body: JSON.stringify({ operationName, query, variables }) });
      const body = (await res.json()) as { data?: Record<string, any>; errors?: any[] };
      const errors = body.errors ?? [];
      return { status: res.status, data: body.data ?? {}, codes: errors.map((e) => e.code), errors, headers: [], ms: 0 };
    },
  };
  await survey(io, part);
  return { report, xplora };
}

describe("the emulator", () => {
  it("answers everything the survey asks as the real Xplora did", async () => {
    // Through JSON, as the real report went
    const said = async (part: "tools" | "more" | Place) => facts(JSON.parse(JSON.stringify((await run(part)).report)));
    expect(await said("tools")).toEqual(observed);
    expect(await said("more")).toEqual(observedMore);
    expect(await said(PLACE)).toEqual(observedAgain);
  });

  it("is left as it was, and the place isn't reported", async () => {
    const { report, xplora } = await run(PLACE);
    const added = (k: (typeof xplora.kids)[number]) => [...k.zones, ...k.alarms, ...k.silent].filter((x) => x.id.endsWith("-new"));
    expect(xplora.count("AddSafeZone")).toBeGreaterThan(0);
    expect(xplora.kids.flatMap(added)).toEqual([]);
    for (const secret of [...Object.values(PLACE), "60.172"]) expect(JSON.stringify(report)).not.toContain(secret);
  });

  it("is asked everything this server can ask", async () => {
    const asked = await Promise.all([run("tools"), run("more"), run(PLACE)]);
    // Audio files other than voice messages: the real account had none
    expect(Object.values(OPERATIONS).map((o) => o.name).filter((name) => !asked.some(({ xplora }) => xplora.count(name)))).toEqual(["FetchChatMp3"]);
  });
});
