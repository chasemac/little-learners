// Exercise the shipped speech/selection functions with synthetic voices;
// no browser or cloud speech provider is contacted.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../scripts/lib.ts";

type Voice = { name: string; lang: string; voiceURI?: string; localService?: boolean };
type Utterance = { text: string; voice: Voice; onend?: () => void };
const src = fs.readFileSync(path.join(ROOT, "shared/pop.js"), "utf8");
const block = src.match(/  var voice = null;[\s\S]*?(?=  \/\* ---------- sparkle confetti)/);
assert.ok(block, "speech implementation must be present");
const speechSource = block[0];

function harness(initial: Voice[], saved = "") {
  let voices = initial;
  const utterances: Utterance[] = [];
  const writes: string[] = [];
  const synth = {
    getVoices: () => voices,
    onvoiceschanged: () => {},
    cancel: () => {},
    speak: (u: Utterance) => {
      utterances.push(u);
      u.onend?.();
    },
  };
  const make = new Function(
    "window",
    "speechSynthesis",
    "SpeechSynthesisUtterance",
    "readPart",
    "writePart",
    "soundOn",
    "fetch",
    "ROOT",
    "getEffects",
    "setTimeout",
    "var voiceListEl = null;\n" + speechSource +
      "\nreturn { englishVoices, setVoiceName, currentVoiceName, speak, sampleVoice, speakSeq };",
  );
  const pop = make(
    { speechSynthesis: synth },
    synth,
    class {
      constructor(public text: string) {}
    },
    () => saved,
    (_: string, name: string) => writes.push(name),
    true,
    () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    "https://example.test/",
    () => false,
    (f: () => void) => f(),
  );
  return {
    pop,
    utterances,
    writes,
    changeVoices: (next: Voice[]) => {
      voices = next;
      synth.onvoiceschanged();
    },
  };
}
const v = (name: string, lang: string, extra: Partial<Voice> = {}): Voice => ({
  name,
  lang,
  localService: true,
  ...extra,
});

Deno.test("ordinary local US voice wins over higher quality foreign voice", () => {
  assert.equal(
    harness([v("Karen (Premium)", "en-AU"), v("Daniel (Enhanced)", "en-GB"), v("Samantha", "en-US")]).pop
      .currentVoiceName(),
    "Samantha",
  );
});
Deno.test("iPad voices avoid robotic and novelty voices by default", () => {
  const ipad = [
    v("Albert", "en-US"),
    v("Eddy", "en-US", { voiceURI: "com.apple.eloquence.en-US.Eddy" }),
    v("Samantha", "en-US"),
    v("Zarvox", "en-US"),
  ];
  assert.equal(harness(ipad).pop.currentVoiceName(), "Samantha");
  assert.equal(harness([...ipad, v("Ava (Enhanced)", "en-US")]).pop.currentVoiceName(), "Ava (Enhanced)");
});
Deno.test("remote and unknown localService voices are never listed or selected, even when saved", () => {
  const h = harness([
    v("Internet US", "en-US", { localService: false }),
    v("Unknown", "en-US", { localService: undefined }),
    v("Daniel", "en-GB"),
  ], "Internet US");
  assert.deepEqual(h.pop.englishVoices().map((voice: Voice) => voice.name), ["Daniel"]);
  assert.equal(h.pop.currentVoiceName(), "Daniel");
  h.pop.setVoiceName("Internet US");
  assert.deepEqual(h.writes, []);
  h.pop.speak("a");
  h.pop.sampleVoice();
  h.pop.speakSeq([{ text: "one" }, { text: "two" }]);
  assert.equal(h.utterances.length, 4);
  assert.ok(h.utterances.every((u) => u.voice.localService === true));
});
Deno.test("no local English voice means silence, including sample and sequence", () => {
  const h = harness([v("Remote", "en-US", { localService: false }), v("Local non-English", "fr-FR")]);
  assert.equal(h.pop.currentVoiceName(), null);
  h.pop.speak("a");
  h.pop.sampleVoice();
  h.pop.speakSeq([{ text: "one" }]);
  assert.deepEqual(h.utterances, []);
  h.changeVoices([v("Samantha", "en-US")]);
  h.pop.speak("a");
  assert.equal(h.utterances.length, 1);
  h.changeVoices([v("Remote", "en-US", { localService: false })]);
  h.pop.speak("b");
  assert.equal(h.utterances.length, 1);
});
Deno.test("ordinary local English voice wins over novelty, and local saved preference works", () => {
  assert.equal(
    harness([v("Boing", "en-US"), v("Rishi", "en-IN"), v("Daniel", "en-GB")])
      .pop.currentVoiceName(),
    "Daniel",
  );
  const h = harness([v("Samantha", "en-US"), v("Rishi", "en-IN")], "Rishi");
  assert.equal(h.pop.currentVoiceName(), "Rishi");
  h.pop.setVoiceName("Samantha");
  assert.deepEqual(h.writes, ["Samantha"]);
});
