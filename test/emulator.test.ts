import { describe, expect, it } from "vitest";
import { survey, type Reply } from "../scripts/survey.mts";
import { OPERATIONS } from "../src/xplora/operations.js";
import { XploraApi } from "../src/xplora/api.js";
import { facts } from "./emulator/facts.js";
import observed from "./emulator/observed.json" with { type: "json" };
import { TIME_ZONE, XploraEmulator } from "./emulator/xplora.js";
import { login } from "./support/family.js";

/** A Tuesday, 16:00 in Helsinki: nothing the family did an hour ago was yesterday */
const START = Date.UTC(2026, 11, 22, 14);

async function run(): Promise<{ report: Record<string, unknown>; xplora: XploraEmulator }> {
  const clock = { now: START };
  const now = () => clock.now;
  const xplora = new XploraEmulator(now);
  const session = await new XploraApi(xplora.fetcher, now).signIn(login());
  const report: Record<string, unknown> = {};
  await survey({
    auth: `Bearer ${session.token}:27ed7670379511eab4a0f367f8eb1312`,
    timeZone: TIME_ZONE,
    now,
    wait: async (ms) => void (clock.now += ms),
    yes: async () => true,
    record: (label, _short, value) => void (report[label] = value),
    heading: () => undefined,
    saveSchema: () => expect.unreachable("the real one gives no schema"),
    gql: async (auth, operationName, query, variables = {}): Promise<Reply> => {
      const res = await xplora.fetcher("", { headers: { "h-backdoor-authorization": auth }, body: JSON.stringify({ operationName, query, variables }) });
      const body = (await res.json()) as { data?: Record<string, any>; errors?: any[] };
      const errors = body.errors ?? [];
      return { status: res.status, data: body.data ?? {}, codes: errors.map((e) => e.code), errors, headers: [], ms: 0 };
    },
  });
  return { report, xplora };
}

describe("the emulator", () => {
  it("answers everything the survey asks as the real Xplora did", async () => {
    // Through JSON, as the real report went
    expect(facts(JSON.parse(JSON.stringify((await run()).report)))).toEqual(observed);
  });

  it("is asked everything this server can ask", async () => {
    const { xplora } = await run();
    // Audio files other than voice messages: the real account had none
    expect(Object.values(OPERATIONS).map((o) => o.name).filter((name) => !xplora.count(name))).toEqual(["FetchChatMp3"]);
  });
});
