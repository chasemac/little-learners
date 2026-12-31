// Plays the pages this copy changed in real browser engines, at tablet and phone
// sizes, with the site's server running and then switched off.
//   npm install --no-save playwright@1 && npx playwright install --with-deps chromium webkit
//   deno task build:static && node tests/browser/trial.mjs (pictures in browser-pictures/)
// It is kept apart from `deno task all` on purpose: the day-to-day checks still
// install nothing. WebKit here is Safari's engine on Linux, not an iPad: sound,
// the Home Screen app and a real iPad keyboard still need a person to try them.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = path.join(ROOT, "browser-pictures");
const PUBLIC = path.join(ROOT, "dist");
const headerLines = fs.readFileSync(path.join(PUBLIC, "_headers"), "utf8").split("\n");
const publicHeaders = Object.fromEntries(
  headerLines.slice(1, headerLines.indexOf("/service-worker.js")).filter((line) => line.startsWith("  ")).map(
    (line) => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
    },
  ),
);
assert.match(publicHeaders["cache-control"], /no-transform/);
assert.match(publicHeaders["content-security-policy"], /connect-src 'self'/);
fs.mkdirSync(OUT, { recursive: true });
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

/** A plain static server that can be switched off for good: that is "offline". */
async function serve() {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    let p = decodeURIComponent(u.pathname);
    // Match Cloudflare's canonical HTML routes; test the packaged assets only.
    if (p.endsWith(".html") && fs.existsSync(path.join(PUBLIC, p))) {
      const canonical = p.endsWith("/index.html") ? p.slice(0, -10) : p.slice(0, -5);
      res.writeHead(307, { location: canonical + u.search });
      return res.end();
    }
    if (p.endsWith("/")) p += "index.html";
    else if (!path.extname(p) && fs.existsSync(path.join(PUBLIC, p + ".html"))) p += ".html";
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      ...publicHeaders,
      ...(p === "/service-worker.js" ? { "cache-control": "no-cache, no-transform" } : {}),
      "content-type": TYPES[path.extname(file)] || "application/octet-stream",
    });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return {
    base: `http://localhost:${srv.address().port}/`,
    stop: () => {
      srv.closeAllConnections();
      return new Promise((r) => srv.close(r));
    },
  };
}

const SCREENS = [
  { name: "ipad-upright", engine: webkit, w: 810, h: 1010, touch: true },
  { name: "ipad-sideways", engine: webkit, w: 1080, h: 740, touch: true },
  { name: "phone", engine: webkit, w: 375, h: 667, touch: true },
  { name: "chrome-tablet", engine: chromium, w: 810, h: 1010, touch: true },
  { name: "chrome-laptop", engine: chromium, w: 1280, h: 720, touch: false },
];

/** @param {string} level the age band the pretend child is in */
function child(level) {
  return {
    "pop-profiles": JSON.stringify([{ id: "p1", name: "Tester", avatar: "🦉", band: 0, level }]),
    "pop-profile": "p1",
  };
}

async function run(screen) {
  const site = await serve();
  const browser = await screen.engine.launch();
  const outside = new Set(), api = new Set(), scriptErrors = [], cspErrors = [];
  const ctx = await browser.newContext({
    viewport: { width: screen.w, height: screen.h },
    hasTouch: screen.touch,
    deviceScaleFactor: 1,
  });
  ctx.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(site.base)) outside.add(r.url());
    if (new URL(r.url()).pathname.startsWith("/api/")) api.add(r.url());
  });
  ctx.setDefaultTimeout(10000);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => scriptErrors.push(e.message));
  await page.exposeFunction("captureCspViolation", (directive) => cspErrors.push(directive));
  await page.addInitScript(() =>
    document.addEventListener(
      "securitypolicyviolation",
      (event) => window.captureCspViolation(event.violatedDirective),
    )
  );
  const press = (sel) => (screen.touch ? page.tap(sel) : page.click(sel));
  /** Tap the middle of something that never stops moving. The lit key pulses for as
      long as it waits, and page.tap would wait for it to stand still. The tap goes to
      the spot on the screen, so anything covering the key would still fail this. */
  async function pressMoving(sel) {
    const b = await page.locator(sel).boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await (screen.touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  }
  const shot = (what) => page.screenshot({ path: path.join(OUT, `${screen.name}-${what}.png`) });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("pop.p1.progress") || "{}"));
  /** Open a page as a child of this band, with nothing played yet. */
  async function as(level, url) {
    await page.goto(site.base + "curriculum.html");
    await page.evaluate((s) => {
      localStorage.clear();
      for (const k in s) localStorage.setItem(k, s[k]);
    }, child(level));
    await page.goto(site.base + url);
    await page.evaluate(() => document.fonts.ready);
  }
  /** Everything a child must reach is on the screen, big enough, and not cut off. */
  async function fits(sel, min, what, scrollOk = false) {
    const r = await page.evaluate(([sel]) => {
      const boxes = [...document.querySelectorAll(sel)].map((n) => n.getBoundingClientRect());
      return {
        n: boxes.length,
        left: Math.min(...boxes.map((b) => b.left)),
        right: Math.max(...boxes.map((b) => b.right)),
        bottom: Math.max(...boxes.map((b) => b.bottom)) + scrollY,
        w: Math.min(...boxes.map((b) => b.width)),
        h: Math.min(...boxes.map((b) => b.height)),
        pageW: document.documentElement.scrollWidth,
        viewW: innerWidth,
        viewH: innerHeight,
      };
    }, [sel]);
    assert.ok(r.n > 0, `${what}: nothing matches ${sel}`);
    assert.ok(r.left >= 0 && r.right <= r.viewW, `${what}: ${sel} runs off the side ${JSON.stringify(r)}`);
    assert.ok(r.pageW <= r.viewW, `${what}: the page scrolls sideways ${JSON.stringify(r)}`);
    if (!scrollOk) assert.ok(r.bottom <= r.viewH, `${what}: ${sel} is below the fold ${JSON.stringify(r)}`);
    assert.ok(r.w >= min && r.h >= min, `${what}: ${sel} is too small ${JSON.stringify(r)}`);
  }

  /** No two buttons or links sit on top of each other, and no label is cut off. */
  async function apart(what) {
    const bad = await page.evaluate(() => {
      const all = [...document.querySelectorAll("button, a[href]")].filter((n) => n.getClientRects().length);
      const out = [];
      all.forEach((a, i) => {
        if (a.scrollWidth > a.clientWidth + 6 && !a.matches(".thing, .key")) {
          out.push("cut off: " + a.outerHTML);
        }
        const p = a.getBoundingClientRect();
        all.slice(i + 1).forEach((b) => {
          if (a.contains(b)) return;
          const q = b.getBoundingClientRect();
          const w = Math.min(p.right, q.right) - Math.max(p.left, q.left);
          const h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (w > 6 && h > 6) {
            out.push(`overlap ${Math.round(w)}x${Math.round(h)}: ${a.outerHTML} ${b.outerHTML}`);
          }
        });
      });
      return out.slice(0, 5);
    });
    assert.deepEqual(bad, [], what);
  }

  // the home page: the font is ours, and both games are there
  await as("found", "index.html");
  assert.ok(await page.evaluate(() => document.fonts.check('700 20px "Fredoka"')), "Fredoka did not load");
  assert.ok(await page.locator('main a[href="apps/key-pop.html"]').count(), "no Key Pop tile");
  await apart("home");
  await shot("home");

  // A stale linked identifier cannot opt a family profile into sync.
  await page.evaluate(() => {
    localStorage.setItem("pop.p1.studentId", "synthetic-not-a-real-student");
    window.dispatchEvent(new Event("online"));
  });
  await page.goto(site.base + "parent.html");
  assert.equal(await page.locator("#linkPanel").count(), 0);
  assert.equal(
    await page.locator('a[href^="http"], #bugBtn').count(),
    0,
    "a child-accessible external link remains in the grown-up area",
  );
  assert.ok(
    await page.evaluate(() =>
      Pop.englishVoices().every((v) => v.localService === true && /^en/i.test(v.lang))
    ),
    "remote voice exposed",
  );
  // Counting Pop: small range for the youngest, tap each object, saved, moves on
  await as("pre", "apps/counting-pop.html");
  await page.evaluate(() => localStorage.setItem("pop.p1.studentId", "synthetic-not-a-real-student"));
  assert.equal(await page.locator("#rail button").count(), 5);
  await page.locator("#rail button").nth(2).click();
  await fits(".thing", 60, "count to 3");
  await apart("count to 3");
  await press(".thing:nth-child(3)");
  await press(".thing:nth-child(1)");
  assert.equal(await page.textContent("#numeral"), "2");
  await shot("count-3");
  await press(".thing:nth-child(2)");
  assert.equal(await page.textContent("#word"), "three fish");
  assert.deepEqual((await saved()).count, { 3: { seen: 1, right: 1 } });
  await page.waitForFunction(() => document.getElementById("counter").textContent === "4 / 5");
  // the biggest number still fits and stays tappable
  await as("y12", "apps/counting-pop.html");
  await page.locator("#rail button").nth(19).click();
  await page.waitForTimeout(500);
  await shot("count-20");
  await fits(".thing", 44, "count to 20");
  await fits(".nav button", 44, "count to 20 navigation");
  await apart("count to 20");

  // Key Pop with no keyboard: the youngest tap the lit key
  await as("pre", "apps/key-pop.html");
  await page.waitForTimeout(500);
  await fits(".key", screen.w < 500 ? 30 : 44, "keyboard");
  await apart("keyboard page");
  await pressMoving(".key.glow");
  assert.equal(Object.keys((await saved()).keys).length, 1, "a tapped key did not save");
  await shot("keys-touch");
  // and with one: right key, wrong key, then a word
  await as("found", "apps/key-pop.html");
  const letter = (await page.textContent(".big")).trim();
  await page.keyboard.press(letter === "Z" ? "q" : "z");
  assert.ok(await page.locator(".key.glow").count(), "a wrong key did not light the right one");
  await page.keyboard.press(letter.toLowerCase());
  assert.deepEqual((await saved()).keys[letter], { seen: 1, right: 0 });
  await page.locator(".level").nth(4).click();
  await page.waitForTimeout(500);
  const word = (await page.locator(".slot").allTextContents()).join("");
  await page.keyboard.press(word[0]);
  await shot("keys-word");
  await page.keyboard.type(word.slice(1));
  assert.deepEqual((await saved()).keys[word], { seen: 1, right: 1 });

  // offline: wait for the stored copy, switch the server off, open every page
  await page.goto(site.base + "index.html");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await site.stop();
  const pages = ["index.html", "parent.html", "placement.html?new=1", "curriculum.html"]
    .concat(fs.readdirSync(path.join(ROOT, "apps")).map((f) => "apps/" + f));
  for (const p of pages) {
    await page.goto(site.base + p);
    const ok = await page.evaluate(() => ({
      title: document.title,
      styled: document.styleSheets.length > 0,
      pop: !document.querySelector('script[src*="pop.js"]') || !!globalThis.Pop,
      parent: !document.querySelector('script[src*="parent-ui.js"]') || !!globalThis.Pop.renderParentUI,
    }));
    assert.ok(ok.title && ok.styled && ok.pop && ok.parent, `offline ${p}: ${JSON.stringify(ok)}`);
  }
  // A canonical location never visited before must resolve its own cached HTML,
  // not silently fall back to the home page.
  await page.goto(site.base + "apps/counting-pop?direct=1");
  assert.equal(await page.locator("#rail button").count(), 10);
  await page.goto(site.base + "parent");
  assert.equal(await page.title(), "Grown-up Corner · Little Learners");
  await page.goto(site.base + "parent.html");
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.fonts.check('700 20px "Fredoka"')), "font missing offline");
  await shot("offline-grown-up-corner");
  await page.goto(site.base + "apps/counting-pop.html");
  await press(".thing");
  assert.ok((await saved()).count, "counting did not save offline");

  await browser.close();
  assert.deepEqual([...outside], [], "a page called another site");
  assert.deepEqual([...api], [], "the local-only app tried to use the API");
  assert.deepEqual(scriptErrors, [], "a page threw an error");
  assert.deepEqual(cspErrors, [], "security policy blocked a site resource");
}

let failed = 0;
await Promise.all(SCREENS.map(async (s) => {
  try {
    await run(s);
    console.log(`ok    ${s.name} (${s.engine.name()}, ${s.w}x${s.h})`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL  ${s.name} (${s.engine.name()}, ${s.w}x${s.h})\n      ${e.message.split("\n").join("\n      ")}`,
    );
  }
}));
process.exit(failed ? 1 : 0);
