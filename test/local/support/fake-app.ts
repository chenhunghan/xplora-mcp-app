/** A made-up project for the local server, with a class that relies on everything Durable Objects promise. */
import { DurableObject } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { choosePinPage } from "../../../src/local/choose-pin.js";
import type { App } from "../../../src/local/daemon.js";

interface Env {
  OWNER_PIN?: string;
  COUNTER: DurableObjectNamespace<Counter>;
}

export class Counter extends DurableObject<Env> {
  private pin = this.env.OWNER_PIN;

  /** Reads, then writes: only right if nothing gets in between */
  async add() {
    const n = ((await this.ctx.storage.get<number>("n")) ?? 0) + 1;
    await this.ctx.storage.get("something else");
    await this.ctx.storage.put("n", n);
    return n;
  }
  async about() {
    return { pid: process.pid, pin: this.pin ?? null };
  }
  async keep(value: unknown) {
    await this.ctx.storage.put("kept", value);
    return this.ctx.storage.get("kept");
  }
  async ringIn(ms: number) {
    await this.ctx.storage.setAlarm(Date.now() + ms);
  }
  async failNext(times: number) {
    await this.ctx.storage.put("fail", times);
  }
  async rung() {
    return { times: (await this.ctx.storage.get<number>("rung")) ?? 0, next: await this.ctx.storage.getAlarm() };
  }
  /** A mistake nobody waits for */
  async careless() {
    void Promise.reject(new Error("careless"));
  }
  override async alarm() {
    await this.ctx.storage.put("rung", (await this.rung()).times + 1);
    const fail = (await this.ctx.storage.get<number>("fail")) ?? 0;
    if (!fail) return;
    await this.ctx.storage.put("fail", fail - 1);
    throw new Error("not now");
  }
}

/** Two requests at once: the first waits here for the second */
let waiting: (() => void) | undefined;
const together = () =>
  new Promise<void>((go) => {
    if (!waiting) return void (waiting = go);
    waiting();
    waiting = undefined;
    go();
  });

/** How many assistants' sessions are open */
let sessions = 0;

const counter = (env: Env) => env.COUNTER.get(env.COUNTER.idFromName("one"));

export const app: App<Env> = {
  classes: { Counter },
  env: (namespace, pin) => ({ COUNTER: namespace("Counter"), ...(pin && { OWNER_PIN: pin }) }),
  setupPath: "/setup",
  pages: async (request, env, choosePin) => {
    if (new URL(request.url).pathname !== "/setup") return new Response("Not found", { status: 404 });
    if (!env.OWNER_PIN) {
      if (request.headers.has("X-Together")) await together();
      return (await choosePinPage(request, choosePin)) ?? new Response("There's a PIN already", { status: 409 });
    }
    return Response.json({ pin: (await counter(env).about()).pin, from: request.headers.get("CF-Connecting-IP"), cookies: request.headers.get("Cookie") });
  },
  server: (env, origin) => {
    const server = new McpServer({ name: "fake", version: "1" });
    sessions += 1;
    server.server.onclose = () => (sessions -= 1);
    const methods = counter(env) as unknown as Record<string, (arg?: unknown) => Promise<unknown>>;
    const tool = (name: string, run: (arg: unknown) => unknown) =>
      server.registerTool(name, { inputSchema: z.object({ arg: z.any().optional() }) }, async ({ arg }) => ({ content: [{ type: "text", text: JSON.stringify((await run(arg)) ?? null) }] }));
    for (const name of ["about", "keep", "ringIn", "failNext", "rung", "careless"]) tool(name, (arg) => methods[name]!(arg));
    tool("add", (times) => Promise.all(Array.from({ length: Number(times ?? 1) }, () => methods["add"]!())));
    tool("origin", () => origin);
    tool("sessions", () => sessions);
    return server;
  },
  waitsFor: (alarm) => alarm - Date.now() < 60_000,
};
