/** `/`: how to add this server to an assistant. Public, so it shows nothing about the account. */
import type { Env } from "./env.js";
import { copyScript, escapeHtml, page } from "./html.js";
import { pinConfigured, PIN_MIN_LENGTH } from "./pin.js";

export async function landing(request: Request, env: Env, version: string): Promise<Response> {
  const { origin } = new URL(request.url);
  const muse = `Install xplora-mcp-app. My server is ${origin}. Follow ${origin}/muse.md for the setup.`;
  const copy = (text: string, label: string) => `<code class="url">${escapeHtml(text)}</code>\n<button type="button" class="secondary" data-copy="${escapeHtml(text)}">${label}</button>`;
  return page({
    title: "Set up xplora-mcp-app",
    body: `<h1>Your Xplora MCP server</h1>
${pinConfigured(env) ? "" : `<p class="error" role="alert">Almost ready: this server has no PIN yet. Add a secret named <code>OWNER_PIN</code>, at least ${PIN_MIN_LENGTH} characters, in Cloudflare.</p>`}
<p>Ask your AI assistant where the kids are, and what reaches their watches.</p>
<ol class="steps">
<li><strong>Add your Xplora account</strong><p>Open <a href="/setup">Setup</a> and enter your PIN.</p></li>
<li><strong>Add this server to your assistant</strong>
<p>Any app that takes a remote MCP server with OAuth (Claude, ChatGPT and others):</p>
${copy(`${origin}/mcp`, "Copy address")}
<p style="margin-top:14px">Muse: paste this into it:</p>
${copy(muse, "Copy Muse prompt")}
<p style="margin-top:14px">A page opens to connect: enter your PIN.</p></li>
<li><strong>Try it</strong><p><em>"Where are the kids?"</em></p></li>
</ol>
<p class="muted">Independent project, not affiliated with Xplora. Don't rely on it in an emergency. · xplora-mcp-app ${escapeHtml(version)}</p>`,
    script: await copyScript(),
  });
}
