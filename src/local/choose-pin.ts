/** The page where the owner chooses the PIN; on Cloudflare it's the OWNER_PIN entered when deploying. */
import { field, page, whose } from "../html.js";
import { whoMadeThis } from "../landing.js";
import { PIN_MIN_LENGTH, sameOrigin } from "../pin.js";
import { version } from "./about.js";

/** `save` says whether this PIN is the one. Null when it isn't: another form was first. */
export async function choosePinPage(request: Request, save: (pin: string) => boolean): Promise<Response | null> {
  if (request.method !== "POST") return form();
  if (!sameOrigin(request)) return form("That didn't work. Try again.", false);
  const data = await request.formData().catch(() => null);
  const pin = String(data?.get("new-pin") ?? "");
  if (pin.length < PIN_MIN_LENGTH) return form(`That's too short. Use at least ${PIN_MIN_LENGTH} characters.`);
  if (pin !== data?.get("again")) return form("Those two weren't the same. Try again.");
  if (!save(pin)) return null;
  return new Response(null, { status: 303, headers: { Location: request.url } });
}

function form(error?: string, wrong = error !== undefined): Response {
  const pin = (name: string, label: string, marked = false) => field({ name, label, type: "password", autocomplete: "new-password", wrong: marked, attributes: `minlength="${PIN_MIN_LENGTH}"` });
  return page({
    title: "Choose a PIN",
    referrerPolicy: "same-origin",
    ...(error && { status: 400, error }),
    body: `${error ? "" : `<p>You need it to change anything here later. At least ${PIN_MIN_LENGTH} characters.</p>`}
<form method="post">${whose("PIN for Xplora")}<div class="fields">${pin("new-pin", "New PIN", wrong)}${pin("again", "The same PIN again")}</div>
<div class="end"><button class="go">Next</button>${whoMadeThis(version)}</div></form>`,
  });
}
