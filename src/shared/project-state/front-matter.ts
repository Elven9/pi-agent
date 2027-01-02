import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, parseDocument, stringify, type Document, type YAMLMap } from "yaml";

/**
 * YAML front matter: a leading `---` line, the YAML, and a closing `---` line. Everything after
 * the closing line is the body, which is never touched.
 */

export interface FrontMatter {
  /** The parsed YAML; undefined when there is no block (or it doesn't parse, see `error`). */
  data: unknown;
  /** The text after the block (the whole text when there is none), byte for byte. */
  body: string;
  /** The YAML between the markers; undefined when there is no block. */
  raw: string | undefined;
  /** The YAML parse error, when the block exists but is not valid YAML. */
  error?: string;
}

/** Splits a leading front matter block off `text`; no block: data and raw undefined, body = text. */
export function parseFrontMatter(text: string): FrontMatter {
  const open = /^---[ \t]*\r?\n/.exec(text);
  if (!open) return { data: undefined, body: text, raw: undefined };
  for (let pos = open[0].length; pos <= text.length; ) {
    const end = text.indexOf("\n", pos);
    const line = text.slice(pos, end === -1 ? text.length : end);
    if (line.trimEnd() === "---") {
      const raw = text.slice(open[0].length, pos);
      const body = end === -1 ? "" : text.slice(end + 1);
      const doc = parseDocument(raw);
      if (doc.errors.length) return { data: undefined, body, raw, error: doc.errors[0]!.message };
      return { data: doc.toJS() ?? undefined, body, raw };
    }
    if (end === -1) break;
    pos = end + 1;
  }
  return { data: undefined, body: text, raw: undefined };
}

const STRINGIFY = { lineWidth: 0, flowCollectionPadding: false } as const;

/**
 * Sets the front matter of `text` to `data` (the whole new front matter: keys missing from it or
 * set to undefined are removed). Only the block is rewritten, through yaml's Document API: existing
 * keys keep their order, comments and formatting when their value is unchanged (scalars keep their
 * comments when changed); new keys are appended. The body stays byte for byte. A text without a
 * block gets one in front. An existing block that is not valid YAML throws.
 */
export function setFrontMatter(text: string, data: Record<string, unknown>): string {
  const fm = parseFrontMatter(text);
  const wanted = Object.entries(data).filter(([, v]) => v !== undefined);
  if (fm.raw === undefined) return `---\n${stringify(Object.fromEntries(wanted), STRINGIFY)}---\n${text}`;
  if (fm.error) throw new Error(`invalid front matter: ${fm.error}`);
  const doc = parseDocument(fm.raw) as Document;
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error("the front matter is not a mapping");
  if (doc.contents === null) doc.contents = doc.createNode({});
  const map = doc.contents as YAMLMap<unknown, unknown>;
  const keep = new Set(wanted.map(([k]) => k));
  for (const pair of [...map.items]) {
    const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
    if (!keep.has(key)) map.delete(pair.key);
  }
  for (const [key, value] of wanted) {
    const node = map.get(key, true);
    if (node !== undefined) {
      const current = isScalar(node) ? node.value : (node as { toJSON?: () => unknown }).toJSON?.();
      if (isDeepStrictEqual(current, value)) continue;
      if (isScalar(node) && (value === null || typeof value !== "object")) {
        node.value = value;
        continue;
      }
    }
    map.set(key, doc.createNode(value));
  }
  return `---\n${doc.toString(STRINGIFY)}---\n${fm.body}`;
}
