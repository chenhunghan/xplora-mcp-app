/**
 * Photos, voice messages and videos from the chats. Photos go into the chat
 * as images; the rest opens from a link on this server that carries its own
 * sealed permission and stops working after ten minutes.
 */
import { UnsealError, type Sealer } from "./crypto.js";
import type { Answer } from "./account.js";
import type { OperationName } from "./xplora/operations.js";

const LINK_MS = 10 * 60_000;

export const MEDIA_KINDS = ["photo", "voice", "audio", "video"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MEDIA_OPERATIONS = { photo: "image", voice: "voice", audio: "mp3", video: "video" } as const satisfies Record<MediaKind, OperationName>;

interface MediaLink {
  uid: string;
  msgId: string;
  kind: MediaKind;
  until: number;
}

export async function mediaLink(sealer: Sealer, origin: string, uid: string, msgId: string, kind: MediaKind): Promise<string> {
  const link: MediaLink = { uid, msgId, kind, until: Date.now() + LINK_MS };
  return `${origin}/media/${await sealer.seal("media", link)}`;
}

/** The type the bytes say they are: only these are ever served or shown. */
export function mediaType(base64: string): { mimeType: string; extension: string } | null {
  const head = Buffer.from(base64.slice(0, 32), "base64").toString("latin1");
  if (head.startsWith("\xff\xd8\xff")) return { mimeType: "image/jpeg", extension: "jpg" };
  if (head.startsWith("\x89PNG")) return { mimeType: "image/png", extension: "png" };
  if (head.startsWith("GIF8")) return { mimeType: "image/gif", extension: "gif" };
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return { mimeType: "image/webp", extension: "webp" };
  if (head.startsWith("#!AMR")) return { mimeType: "audio/amr", extension: "amr" };
  if (head.startsWith("ID3") || /^\xff[\xe2-\xfb]/.test(head)) return { mimeType: "audio/mpeg", extension: "mp3" };
  if (head.slice(4, 8) === "ftyp") return { mimeType: "video/mp4", extension: "mp4" };
  return null;
}

export async function handleMedia(request: Request, sealer: Sealer, ask: (name: OperationName, variables: Record<string, unknown>) => Promise<Answer>): Promise<Response> {
  const text = (body: string, status: number) => new Response(body, { status, headers: { "Cache-Control": "no-store" } });
  let link: MediaLink;
  try {
    link = await sealer.open<MediaLink>("media", new URL(request.url).pathname.slice("/media/".length));
  } catch (err) {
    if (err instanceof UnsealError) return text("Not found", 404);
    throw err;
  }
  if (link.until < Date.now()) return text("This link has expired. Ask your assistant to open the message again.", 410);
  const answer = await ask(MEDIA_OPERATIONS[link.kind], { uid: link.uid, msgId: link.msgId });
  if (!answer.ok) return text(`${answer.message}${answer.maybeDone ? " Try again in a few minutes." : ""}`, 502);
  const type = typeof answer.data === "string" ? mediaType(answer.data) : null;
  if (!type) return text("Xplora has no file for this message.", 404);
  return new Response(Buffer.from(answer.data as string, "base64"), {
    headers: {
      "Content-Type": type.mimeType,
      "Content-Disposition": `inline; filename="xplora-${link.kind}.${type.extension}"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}
