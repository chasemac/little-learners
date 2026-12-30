// Which voice a device starts with. shared/pop.js needs a page to load, so this
// lifts the shipped ranking function out of it and runs that, not a copy.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../scripts/lib.ts";

type Voice = { name: string; lang: string; voiceURI?: string; localService?: boolean };

const src = fs.readFileSync(path.join(ROOT, "shared/pop.js"), "utf8");
const block = src.match(/ {2}var SILLY =[\s\S]*?function scoreVoice[\s\S]*?\n {2}\}\n/);
assert.ok(block, "shared/pop.js should still define SILLY ... scoreVoice together");
const scoreVoice = new Function(block[0] + "\nreturn scoreVoice;")() as (v: Voice) => number;

/** The voice Pop would pick: highest score, first listed on a tie. */
function best(voices: Voice[]): string {
  return voices.slice().sort((a, b) => scoreVoice(b) - scoreVoice(a))[0].name;
}
const v = (name: string, lang: string, extra: Partial<Voice> = {}): Voice => ({ name, lang, ...extra });

Deno.test("a US voice wins over a better-quality voice in another accent", () => {
  assert.equal(
    best([v("Karen (Premium)", "en-AU"), v("Daniel (Enhanced)", "en-GB"), v("Samantha", "en-US")]),
    "Samantha",
  );
});

Deno.test("an iPad's list does not start a child on a robotic or novelty voice", () => {
  const ipad = [
    v("Albert", "en-US"),
    v("Bad News", "en-US"),
    v("Eddy (English (US))", "en-US", { voiceURI: "com.apple.eloquence.en-US.Eddy" }),
    v("Fred", "en-US"),
    v("Grandma (English (US))", "en-US"),
    v("Karen", "en-AU"),
    v("Samantha", "en-US"),
    v("Zarvox", "en-US"),
  ];
  assert.equal(best(ipad), "Samantha");
  assert.equal(best([...ipad, v("Ava (Enhanced)", "en-US")]), "Ava (Enhanced)");
});

Deno.test("a voice on the device beats one that needs the internet", () => {
  assert.equal(
    best([
      v("Google US English", "en-US", { localService: false }),
      v("Samantha", "en-US", { localService: true }),
    ]),
    "Samantha",
  );
  // and with nothing else on offer, the internet voice still beats silence
  assert.equal(
    best([
      v("Google UK English Female", "en-GB", { localService: false }),
      v("Google US English", "en-US", { localService: false }),
    ]),
    "Google US English",
  );
});

Deno.test("with no US voice, any ordinary English voice is used before a novelty one", () => {
  assert.equal(best([v("Boing", "en-US"), v("Rishi", "en-IN"), v("Daniel", "en-GB")]), "Daniel");
  assert.equal(best([v("Boing", "en_US"), v("Rishi", "en-IN")]), "Rishi");
});
