/**
 * Plan codenames: `<YYYY-MM>-<adjective>-<noun>`, picked from built-in word lists and unique
 * across every plans/<repo>/ folder.
 */

export const ADJECTIVES = [
  "amber", "ancient", "autumn", "bold", "brave", "bright", "calm", "clever", "coral", "crimson",
  "crisp", "dawn", "deep", "eager", "early", "ember", "fair", "fleet", "gentle", "glad",
  "golden", "grand", "green", "hidden", "humble", "iron", "ivory", "jade", "keen", "kind",
  "lively", "lucky", "lunar", "mellow", "misty", "modest", "nimble", "noble", "north", "patient",
  "plain", "proud", "quiet", "rapid", "rustic", "sage", "silver", "simple", "solar", "steady",
  "still", "stout", "sunny", "swift", "tidy", "true", "vivid", "warm", "wild", "wise",
] as const;

export const NOUNS = [
  "anchor", "arrow", "aspen", "badger", "beacon", "birch", "bridge", "brook", "canyon", "cedar",
  "comet", "compass", "crane", "delta", "falcon", "fern", "finch", "fjord", "forge", "fox",
  "garden", "glacier", "harbor", "hawk", "heron", "island", "kestrel", "lantern", "ledger", "lynx",
  "maple", "meadow", "mesa", "otter", "owl", "pebble", "pine", "plover", "quarry", "raven",
  "reef", "ridge", "river", "robin", "sparrow", "spruce", "summit", "swallow", "thicket", "tide",
  "timber", "trail", "valley", "willow", "wren", "yarrow", "zephyr", "orchard", "lark", "basin",
] as const;

/** YYYY-MM of a date (local time). */
export const yearMonth = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

/**
 * A codename not in `taken`: random words first, then (very unlikely to be needed) every
 * combination in order. Throws when every combination of the month is taken.
 */
export function pickCodename(now: Date, taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const prefix = yearMonth(now);
  const at = <T>(list: readonly T[]) => list[Math.floor(random() * list.length) % list.length]!;
  for (let i = 0; i < 50; i++) {
    const name = `${prefix}-${at(ADJECTIVES)}-${at(NOUNS)}`;
    if (!taken.has(name)) return name;
  }
  for (const a of ADJECTIVES) for (const n of NOUNS) if (!taken.has(`${prefix}-${a}-${n}`)) return `${prefix}-${a}-${n}`;
  throw new Error(`every codename of ${prefix} is taken; give one with codename`);
}
