/** `/`: how to add this server to an assistant, one step at a time. Public, so it shows nothing about the account. */
import type { WorkerEnv } from "./env.js";
import { ask, copyScript, escapeHtml, page, pick } from "./html.js";
import { noPinPage, pinConfigured } from "./pin.js";

interface Assistant {
  name: string;
  /** What to do there. Trusted HTML. */
  steps: string[];
  open?: string;
}

/** Seen in the services' own help pages on 2026-12-23. */
const ASSISTANTS: Record<string, Assistant> = {
  chatgpt: {
    name: "ChatGPT",
    open: "https://chatgpt.com/plugins",
    steps: ["Press <b>+</b>, then <b>Add custom MCP server</b>.", "Name it Xplora, and paste the address.", "Press <b>I understand and want to continue</b>, then <b>Create as a plugin</b>."],
  },
  claude: {
    name: "Claude",
    open: "https://claude.ai/customize/connectors",
    steps: ["Press <b>+ Add</b>, then <b>Add custom connector</b>.", "Paste, and press <b>Continue</b>.", "Press <b>Add</b>, then <b>Connect</b>."],
  },
  muse: { name: "Muse", steps: [] },
  other: { name: "your assistant", steps: [] },
};

export const whoMadeThis = (version: string): string =>
  ask("Who made this?", `An independent project, not Xplora. Don't rely on it in an emergency: SOS alerts come to you in the Xplora app. This is xplora-mcp-app ${escapeHtml(version)}.`);

function which(version: string): Response {
  return page({
    title: "Which assistant do you use?",
    body: `<div class="fields">${Object.entries(ASSISTANTS)
      .map(([key, { name }]) => pick(key === "other" ? "Another one" : name, undefined, `/?for=${key}`))
      .join("")}</div>
<div class="end"><a class="quiet" href="/setup">Settings</a>${whoMadeThis(version)}</div>`,
  });
}

async function copy(key: string, { name }: Assistant, origin: string): Promise<Response> {
  const muse = key === "muse";
  const text = muse ? `Install xplora-mcp-app. My server is ${origin}. Follow ${origin}/muse.md for the setup.` : `${origin}/mcp`;
  const next = key === "other" ? "Your assistant" : name;
  return page({
    title: muse ? "Copy this message" : "Copy your address",
    body: `<p>${muse ? "You send it to Muse next." : `${next} asks for it next.`}</p>
<p class="say">${escapeHtml(text)}</p>
<div class="end"><a class="go" href="/?for=${key}&amp;copied" data-copy="${escapeHtml(text)}">Copy</a></div>`,
    script: await copyScript(),
  });
}

function add(key: string, { name, steps, open }: Assistant): Response {
  const again = `<a class="quiet" href="/?for=${key}">Copy it again</a>`;
  if (key === "muse") return page({ title: "Paste it in Muse", body: `<p>Send it like any message. Muse gives you a page to open, where you enter your PIN.</p><div class="end">${again}</div>` });
  if (key === "other") {
    return page({
      title: "Add it in your assistant",
      body: `<p>Paste it where your assistant asks for a connector's address.</p><div class="end">${again}${ask("Where is that?", "Look in its settings for connectors, plugins, apps or MCP servers. If it asks how to sign in, choose OAuth.")}</div>`,
    });
  }
  return page({
    title: `Add it in ${name}`,
    body: `<ol>${steps.map((s) => `<li>${s}</li>`).join("")}</ol>
<div class="end"><a class="go" href="${open}" target="_blank" rel="noopener">Open ${name}</a>${again}</div>`,
  });
}

export async function landing(request: Request, env: WorkerEnv, version: string): Promise<Response> {
  if (!pinConfigured(env)) return noPinPage();
  const { origin, searchParams } = new URL(request.url);
  const key = searchParams.get("for") ?? "";
  if (!Object.hasOwn(ASSISTANTS, key)) return which(version);
  return searchParams.has("copied") ? add(key, ASSISTANTS[key]!) : copy(key, ASSISTANTS[key]!, origin);
}
