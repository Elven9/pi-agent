import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";

/** Marks a skill directory (Agent Skills spec). */
export const SKILL_FILE = "SKILL.md";

/**
 * Group folders: `skills/<group>/<skill>/SKILL.md` are shared skills (loaded for every profile),
 * kept together only for organization. Listed explicitly so a misspelled profile folder still
 * fails instead of silently becoming shared.
 */
export const SKILL_GROUPS: readonly string[] = ["synology"];

async function isDir(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

/** Visible subdirectories (symlinks followed), sorted by name so the skill order is stable. */
async function subdirs(dir: string): Promise<string[]> {
  const names = (await readdir(dir)).filter((n) => !n.startsWith(".")).sort();
  const dirs: string[] = [];
  for (const name of names) if (await isDir(join(dir, name))) dirs.push(name);
  return dirs;
}

/** Options of resolveSkills. */
export interface LayoutOptions {
  /**
   * Role names: their folders (`skills/<role>/`) must hold no manual-only skill
   * (`disable-model-invocation: true`), since a role has no user to start one. Unset: not checked.
   */
  roles?: readonly string[];
}

/**
 * This package's skill directories for one profile (scenario or role), as absolute paths: the
 * layout check of `skills/` (the scenario profile extension selects the skills pi loaded with
 * keepSkill, which follows the same rules). Tested against the repo's skills folder.
 *
 * Layout of `skillsDir`:
 * - `<skill>/SKILL.md`: a shared skill, loaded for every profile.
 * - `<group>/<skill>/SKILL.md`: also a shared skill; `<group>` is in `groups` (SKILL_GROUPS).
 * - `<profile>/<skill>/SKILL.md`: a skill loaded only for that profile.
 *
 * Shared skills come first (top-level folders sorted by name, a group's skills sorted in its
 * place), then the profile's, sorted by directory name, so the skills part of the system
 * prompt (and its cached prefix) stays byte-stable. Throws on a top-level directory that is
 * neither a skill, a group nor a known profile, on a directory that is more than one of those,
 * on a group or profile subdirectory without SKILL.md, on duplicate skill directory names
 * (pi would silently keep the first) and, with `options.roles`, on a manual-only skill in a role
 * folder. Files (READMEs) and dot entries are ignored. A missing `skillsDir` means no skills.
 */
export async function resolveSkills(
  skillsDir: string,
  profile: string,
  knownProfiles: readonly string[],
  groups: readonly string[] = SKILL_GROUPS,
  options: LayoutOptions = {},
): Promise<string[]> {
  if (!(await isDir(skillsDir))) return [];
  const known = new Set(knownProfiles);
  const roles = new Set(options.roles ?? []);
  const groupSet = new Set(groups);
  for (const g of groupSet) if (known.has(g)) throw new Error(`"${g}" is both a skill group and a profile name`);
  const shared: string[] = [];
  let profileDir: string | undefined;

  for (const name of await subdirs(skillsDir)) {
    const dir = join(skillsDir, name);
    const isSkill = await isFile(join(dir, SKILL_FILE));
    if (isSkill && known.has(name)) {
      throw new Error(`${dir}: has ${SKILL_FILE} but is also a profile name; rename the skill`);
    }
    if (isSkill && groupSet.has(name)) {
      throw new Error(`${dir}: has ${SKILL_FILE} but is also a skill group; rename the skill`);
    }
    if (isSkill) shared.push(dir);
    else if (groupSet.has(name)) shared.push(...(await skillSubdirs(dir, "grouped")));
    else if (!known.has(name)) {
      throw new Error(
        `${dir}: neither a shared skill (no ${SKILL_FILE}), a skill group (${[...groupSet].join(", ")}) nor a profile folder (known profiles: ${[...known].join(", ")})`,
      );
    } else {
      if (name === profile) profileDir = dir;
      if (roles.has(name)) await checkNoManualOnly(name, await skillSubdirs(dir, "profile"));
    }
  }

  const own = profileDir ? await skillSubdirs(profileDir, "profile") : [];

  const all = [...shared, ...own];
  const seen = new Map<string, string>();
  for (const dir of all) {
    const name = basename(dir);
    const other = seen.get(name);
    if (other) throw new Error(`skill "${name}" is defined twice: ${other} and ${dir}`);
    seen.set(name, dir);
  }
  return all;
}

/** Subdirectories of a group or profile folder; each must be a skill. */
async function skillSubdirs(parent: string, kind: "grouped" | "profile"): Promise<string[]> {
  const dirs: string[] = [];
  for (const name of await subdirs(parent)) {
    const dir = join(parent, name);
    if (!(await isFile(join(dir, SKILL_FILE)))) throw new Error(`${dir}: ${kind} skill without ${SKILL_FILE}`);
    dirs.push(dir);
  }
  return dirs;
}

/** Whether a SKILL.md's frontmatter sets `disable-model-invocation: true` (only the user can start it). */
export function isManualOnly(skillFile: string): boolean {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skillFile);
  return !!m && /^disable-model-invocation:\s*true\s*$/m.test(m[1]!);
}

/** Throws on a manual-only skill in a role's folder: a role has no user to start it. */
async function checkNoManualOnly(role: string, skillDirs: readonly string[]): Promise<void> {
  for (const dir of skillDirs) {
    if (isManualOnly(await readFile(join(dir, SKILL_FILE), "utf8"))) {
      throw new Error(`skills/${role}/${basename(dir)}: manual-only skill in a role folder`);
    }
  }
}
