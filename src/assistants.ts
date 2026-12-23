/**
 * Where assistants have people sent back to, whole: a host alone would also
 * cover other addresses there that anyone can set up (a custom GPT's, for one).
 */
const KNOWN = new Map([
  ["https://claude.ai/api/mcp/auth_callback", "Claude"],
  ["https://claude.com/api/mcp/auth_callback", "Claude"],
  ["https://chatgpt.com/connector_platform_oauth_redirect", "ChatGPT"],
  ["https://agent.meta.ai/api/hatch/oauth/callback", "Muse"],
]);

/** The assistant with this return address, if we know it. */
export const assistantAt = (redirectUri: string | undefined): string | undefined => KNOWN.get(redirectUri ?? "");
