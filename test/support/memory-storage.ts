import type { VaultStorage } from "../../src/vault.js";

/** DurableObjectStorage's key-value calls over a Map. */
export class MemoryStorage implements VaultStorage {
  data = new Map<string, unknown>();
  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string) {
    return this.data.delete(key);
  }
  async list<T>({ prefix }: { prefix: string }) {
    return new Map([...this.data].filter(([k]) => k.startsWith(prefix)).sort().map(([k, v]) => [k, structuredClone(v) as T]));
  }
}
