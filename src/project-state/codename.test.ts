import { test } from "node:test";
import assert from "node:assert/strict";
import { ADJECTIVES, NOUNS, pickCodename } from "./codename.ts";

test("pickCodename: <YYYY-MM>-<adjective>-<noun> from the word lists, skipping taken ones", () => {
  const now = new Date(2027, 0, 2);
  assert.equal(pickCodename(now, new Set(), () => 0), "2027-01-amber-anchor");
  assert.equal(pickCodename(now, new Set(["2027-01-amber-anchor"]), () => 0), "2027-01-amber-arrow");
  assert.equal(new Set(ADJECTIVES).size, ADJECTIVES.length);
  assert.equal(new Set(NOUNS).size, NOUNS.length);
});
