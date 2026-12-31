import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const script = fs.readFileSync(
  new URL("../service-worker.js", import.meta.url),
  "utf8",
);

type Extendable = { waitUntil: (p: Promise<void>) => void };

function fixture(missing: string | null) {
  const handlers = new Map<
    string,
    (event: { waitUntil: (p: Promise<void>) => void }) => void
  >();
  const before = "pop-cache-v20-previous";
  const unrelated = "another-app-cache";
  const entries = new Set([before, unrelated]);
  let claimed = false;
  const sandbox = {
    self: {
      addEventListener(name: string, handler: (event: Extendable) => void) {
        handlers.set(name, handler);
      },
      clients: {
        claim: () => {
          claimed = true;
        },
      },
      location: { origin: "https://example.test" },
    },
    caches: {
      open: (key: string) => {
        entries.add(key);
        return Promise.resolve({ put: () => Promise.resolve() });
      },
      keys: () => Promise.resolve([...entries]),
      delete: (key: string) => Promise.resolve(entries.delete(key)),
    },
    Request: class {
      url: string;
      constructor(url: string) {
        this.url = url;
      }
    },
    fetch: (request: { url: string }) => Promise.resolve({ ok: request.url !== missing, redirected: false }),
  };
  vm.runInNewContext(script, sandbox);
  function dispatch(name: string) {
    let pending: Promise<void> | undefined;
    handlers.get(name)?.({
      waitUntil: (p) => {
        pending = p;
      },
    });
    assert.ok(pending);
    return pending;
  }
  return { before, unrelated, entries, dispatch, claimed: () => claimed };
}

Deno.test("failed update keeps the previous release and unrelated cache", async () => {
  const f = fixture("apps/counting-pop.html");
  await assert.rejects(f.dispatch("install"), /Missing offline asset/);
  assert.deepEqual([...f.entries], [f.before, f.unrelated]);
  assert.equal(f.claimed(), false);
});

Deno.test("complete release removes only older app caches on activation", async () => {
  const f = fixture(null);
  await f.dispatch("install");
  assert.equal(f.entries.size, 3);
  assert.ok(f.entries.has(f.before));
  await f.dispatch("activate");
  assert.equal(f.entries.has(f.before), false);
  assert.equal(f.entries.has(f.unrelated), true);
  assert.equal(f.entries.size, 2);
  assert.equal(f.claimed(), true);
});
