import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Folders of profile definitions (`<folder>/<name>.ts`, the profile named after its file). */
const DEFINITION_DIRS = ["scenarios", "roles"] as const;
/** Folders of profile texts (`<folder>/<name>.md`, owned by profile `<name>`). */
const TEXT_DIRS = ["prompts", "rules"] as const;

/** An import of a text file by a definition: `from "../prompts/x.md"`. */
const TEXT_IMPORT = /from\s+["']\.\.\/(prompts|rules)\/([^"'/]+\.md)["']/g;

async function list(dir: string, ext: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith(ext) && !n.endsWith(`.test${ext}`)).sort();
}

/**
 * Prompt ownership in a profiles folder (`src/shared/profiles/`, design 2027-01-north-kestrel):
 * every profile in `profiles` has `prompts/<name>.md`, and every file in `prompts/` and `rules/`
 * is imported by exactly one definition (`scenarios/<name>.ts`, `roles/<name>.ts`), the one it is
 * named after. Definitions are read as text (their import paths), so a fixture folder works too.
 * Returns the problems, empty when none.
 */
export async function promptFileErrors(profilesDir: string, profiles: readonly string[]): Promise<string[]> {
  /** "prompts/x.md" -> names of the definitions importing it. */
  const importers = new Map<string, string[]>();
  for (const dir of DEFINITION_DIRS) {
    for (const file of await list(join(profilesDir, dir), ".ts")) {
      const owner = file.slice(0, -".ts".length);
      const source = await readFile(join(profilesDir, dir, file), "utf8");
      for (const [, folder, name] of source.matchAll(TEXT_IMPORT)) {
        const key = `${folder}/${name}`;
        const by = importers.get(key) ?? [];
        if (!by.includes(owner)) by.push(owner);
        importers.set(key, by);
      }
    }
  }
  const errors: string[] = [];
  const prompts = new Set(await list(join(profilesDir, "prompts"), ".md"));
  for (const name of profiles) if (!prompts.has(`${name}.md`)) errors.push(`profile ${name} has no prompts/${name}.md`);
  for (const dir of TEXT_DIRS) {
    for (const file of await list(join(profilesDir, dir), ".md")) {
      const key = `${dir}/${file}`;
      const by = (importers.get(key) ?? []).sort();
      const owner = file.slice(0, -".md".length);
      if (by.length === 0) errors.push(`${key} is imported by no profile`);
      else if (by.length > 1 || by[0] !== owner) errors.push(`${key} is imported by ${by.join(", ")}`);
    }
  }
  return errors;
}
