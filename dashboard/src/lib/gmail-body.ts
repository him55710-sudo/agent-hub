import { compile } from "html-to-text";

export type GmailPart = {
  mime_type?: string;
  filename?: string;
  body?: { content?: string | null; base64_url_content?: string | null; attachment_id?: string | null };
  headers?: { name: string; value: string }[];
  parts?: GmailPart[];
};

const bodyText = compile({
  wordwrap: false,
  selectors: [
    { selector: "blockquote", format: "skip" },
    { selector: ".gmail_quote", format: "skip" },
    { selector: ".gmail_attr", format: "skip" },
    { selector: "img", format: "skip" },
  ],
});

function inlineText(part: GmailPart, mimeType: string): string | undefined {
  if (part.filename || part.body?.attachment_id ||
      part.headers?.some(h => h.name.toLowerCase() === "content-disposition" && /^attachment\b/i.test(h.value.trim()))) {
    return;
  }
  const type = part.mime_type?.split(";", 1)[0].trim().toLowerCase();
  if (type === mimeType) {
    const content = part.body?.content || (part.body?.base64_url_content
      ? Buffer.from(part.body.base64_url_content, "base64url").toString("utf8") : "");
    const text = mimeType === "text/html" ? bodyText(content) : content;
    if (text.trim()) return text;
  }
  if (!type?.startsWith("multipart/")) return;
  for (const nested of part.parts ?? []) {
    const text = inlineText(nested, mimeType);
    if (text) return text;
  }
}

export function gmailBody(part?: GmailPart): string | undefined {
  if (part) return inlineText(part, "text/plain") ?? inlineText(part, "text/html");
}
