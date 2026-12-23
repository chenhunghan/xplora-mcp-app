/** The page where the owner chooses the PIN; on Cloudflare it's the OWNER_PIN entered when deploying. */
import { page } from "../html.js";
import { PIN_MIN_LENGTH, sameOrigin } from "../pin.js";

/** `save` says whether this PIN is the one. Null when it isn't: another form was first. */
export async function choosePinPage(request: Request, save: (pin: string) => boolean): Promise<Response | null> {
  if (request.method !== "POST") return form();
  if (!sameOrigin(request)) return form("This form must be sent from this page.");
  const data = await request.formData().catch(() => null);
  const pin = String(data?.get("new-pin") ?? "");
  if (pin.length < PIN_MIN_LENGTH) return form(`Choose at least ${PIN_MIN_LENGTH} characters.`);
  if (pin !== data?.get("again")) return form("The two PINs differ.");
  if (!save(pin)) return null;
  return new Response(null, { status: 303, headers: { Location: request.url } });
}

function form(error?: string): Response {
  return page({
    title: "Choose a PIN",
    referrerPolicy: "same-origin",
    status: error ? 400 : 200,
    body: `<h1>Choose a PIN</h1><p>This server runs on this computer and keeps everything here. It asks for the PIN before anything on its own pages changes.</p>
${error ? `<p class="error">${error}</p>` : ""}
<form method="post"><label for="new-pin">New PIN</label><input id="new-pin" name="new-pin" type="password" autocomplete="new-password" minlength="${PIN_MIN_LENGTH}" required autofocus>
<label for="again">Once more</label><input id="again" name="again" type="password" autocomplete="new-password" minlength="${PIN_MIN_LENGTH}" required>
<button type="submit">Save</button></form>`,
  });
}
