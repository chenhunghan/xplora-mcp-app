import type { CallToolResult } from "@modelcontextprotocol/server";

/** An error whose message the assistant may see. */
export class ToolError extends Error {}

/** The same data as text and structured: some apps show the model only one of them. */
export function ok(data: Record<string, unknown>, _meta?: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data, ...(_meta && { _meta }) };
}

export function fail(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

/** Errors as the assistant may see them: never raw internals. */
export async function guarded(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (err) {
    return fail(err instanceof ToolError ? err.message : "Something went wrong in this server. Try again in a moment.");
  }
}
