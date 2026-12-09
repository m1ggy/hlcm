import { inflateSync } from "node:zlib";

/** Every string drawn on the PDF's pages. pdf-lib writes the standard
 * fonts' text as hex strings inside Flate-compressed content streams. */
export function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  let out = "";
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    let content: string;
    try {
      content = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const hex of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out += Buffer.from(hex[1], "hex").toString("latin1") + "\n";
  }
  return out;
}
