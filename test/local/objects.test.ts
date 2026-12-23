import { afterEach, expect, it, vi } from "vitest";
import { Objects } from "../../src/local/objects.js";
import { Store } from "../../src/local/storage.js";

afterEach(() => void vi.useRealTimers());

it("passes copies in and out of an object, as if it were elsewhere", async () => {
  class Keeper {
    private list: string[] = [];
    keep = async (list: string[]) => void (this.list = list);
    kept = async () => this.list;
  }
  const objects = new Objects(new Store(":memory:"), { Keeper });
  const keeper = (objects.namespace("Keeper") as unknown as { get: (name: string) => Keeper }).get("one");
  const mine = ["a"];
  const done = keeper.keep(mine);
  mine.push("added on the way");
  await done;
  (await keeper.kept()).push("added to the answer");
  expect(await keeper.kept()).toEqual(["a"]);
});

it("rings an alarm soon after the computer wakes up, though timers stood still while it slept", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let rung = 0;
  class Sleeper {
    private ctx: DurableObjectState;
    constructor(ctx: DurableObjectState) {
      this.ctx = ctx;
    }
    set = (at: number) => this.ctx.storage.setAlarm(at);
    alarm = async () => void (rung += 1);
  }
  const objects = new Objects(new Store(":memory:"), { Sleeper });
  const sleeper = objects.namespace("Sleeper") as unknown as { get: (name: string) => Sleeper };
  await sleeper.get("one").set(Date.now() + 3_600_000);
  await vi.advanceTimersByTimeAsync(50 * 60_000);
  expect(rung).toBe(0);
  // Moves the clock, not the timers
  vi.setSystemTime(Date.now() + 8 * 3_600_000);
  await vi.advanceTimersByTimeAsync(61_000);
  expect(rung).toBe(1);
});

it("waits before it rings again when the disk takes no writes, and goes on once it does", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let rung = 0;
  /** Sets its next alarm itself, like the vault that takes messages off a watch */
  class Weekly {
    private ctx: DurableObjectState;
    constructor(ctx: DurableObjectState) {
      this.ctx = ctx;
    }
    set = (at: number) => this.ctx.storage.setAlarm(at);
    alarm = async () => {
      rung += 1;
      await this.ctx.storage.setAlarm(Date.now() + 3_600_000);
    };
  }
  const store = new Store(":memory:");
  const objects = new Objects(store, { Weekly });
  const weekly = objects.namespace("Weekly") as unknown as { get: (name: string) => Weekly };
  await weekly.get("one").set(Date.now() + 1000);
  const full = vi.spyOn(store, "setAlarm").mockImplementation(() => {
    throw new Error("database or disk is full");
  });
  await vi.advanceTimersByTimeAsync(2900);
  expect(rung).toBe(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(rung).toBe(2);
  // Longer than a failing alarm is tried
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(rung).toBeLessThan(15);
  full.mockRestore();
  const before = rung;
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  expect(rung).toBe(before + 1);
  expect(objects.nextAlarm()).toBeGreaterThan(Date.now() + 3_000_000);
});
