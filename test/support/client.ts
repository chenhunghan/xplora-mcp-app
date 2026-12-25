import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../src/server.js";
import type { family } from "./family.js";

/** An assistant connected to the server, whose waits only move the family's clock. */
export async function connect(f: ReturnType<typeof family>, origin: string) {
  let slept = 0;
  const server = createServer({
    origin,
    version: "0",
    sealer: f.sealer,
    account: {
      request: (...a) => f.account.request(...a),
      loginInfo: () => f.account.loginInfo(),
      rateLimit: (...a) => f.vault.rateLimit(...a),
      addTemporary: (...a) => f.temporaries.add(...a),
      replaceTemporary: (...a) => f.temporaries.replace(...a),
      endTemporary: (...a) => f.temporaries.end(...a),
      temporary: (...a) => f.temporaries.list(...a),
    },
    sleep: async (ms) => {
      slept += ms;
      f.clock.now += ms;
    },
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const content = r.content as { type: string; text?: string; mimeType?: string }[];
    return { error: Boolean(r.isError), text: content.find((c) => c.type === "text")?.text ?? "", content, data: (r.structuredContent ?? {}) as Record<string, any> };
  };
  return { client, call, slept: () => slept };
}
