/* Pop Learning — service worker
   Precaches the whole suite so it runs offline once installed. */
"use strict";

var VERSION = "pop-v22"; // Refresh cached HTML after disabling edge analytics injection.
// ASSETS_HASH is a digest of every precached file, written by `deno task stamp`.
// Because the cache name includes it, the cache busts automatically whenever
// any asset changes — CI fails if this is stale (see scripts/validate.ts).
var ASSETS_HASH = "e89536ad5d";
var CACHE = "pop-cache-" + VERSION + "-" + ASSETS_HASH;

// All paths are relative to this script (the repo root).
var PRECACHE = [
  "./",
  "index.html",
  "parent.html",
  "placement.html",
  "curriculum.html",
  "manifest.webmanifest",
  "shared/pop.css",
  "shared/fonts/fredoka-latin-wght-normal.woff2",
  "shared/parent-ui.css",
  "shared/parent-ui.js",
  "shared/profile-core.js",
  "shared/pop.js",
  "shared/qrcode.js",
  "shared/share.js",
  "shared/data.js",
  "shared/content.js",
  "shared/plan-core.js",
  "shared/maths-core.js",
  "shared/placement.js",
  "shared/plan.js",
  "sounds/manifest.json",
  // Content packs: cached as bytes for every band (offline-first is the
  // product promise) but only the selected band's are ever executed — that is
  // shared/content.js's job, at the moment a game needs them.
  "content/manifest.json",
  "content/pre/phonics.js",
  "content/pre/maths.js",
  "content/pre/words.js",
  "content/found/phonics.js",
  "content/found/reading.js",
  "content/found/maths.js",
  "content/found/words.js",
  "content/y12/phonics.js",
  "content/y12/reading.js",
  "content/y12/maths.js",
  "content/y34/phonics.js",
  "content/y34/reading.js",
  "content/y34/maths.js",
  "content/y34/spelling.js",
  "content/y56/phonics.js",
  "content/y56/reading.js",
  "content/y56/maths.js",
  "content/y56/spelling.js",
  "apps/animal-pop.html",
  "apps/color-pop.html",
  "apps/where-is-it.html",
  "apps/alphabet-pop.html",
  "apps/sound-match.html",
  "apps/first-sounds.html",
  "apps/letter-trace.html",
  "apps/key-pop.html",
  "apps/sound-it-out.html",
  "apps/word-families.html",
  "apps/rhyme-time.html",
  "apps/magic-e.html",
  "apps/spell-it.html",
  "apps/word-builders.html",
  "apps/spelling-rules.html",
  "apps/homophones.html",
  "apps/proofread.html",
  "apps/digraphs.html",
  "apps/blends.html",
  "apps/vowel-teams.html",
  "apps/sight-words.html",
  "apps/sentence-pop.html",
  "apps/story-pop.html",
  "apps/speed-words.html",
  "apps/phonics-check.html",
  "apps/counting-pop.html",
  "apps/quick-count.html",
  "apps/make-ten.html",
  "apps/add-take.html",
  "apps/skip-count.html",
  "apps/shapes.html",
  "apps/table-dash.html",
  "apps/fraction-pop.html",
  "apps/money-time.html",
  "apps/word-problems.html",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-180.png",
  "icons/icon-maskable-512.png",
];

// Some static hosts answer "index.html" with a redirect to "/". A browser
// refuses a redirected response as the answer to opening a page, so a copy
// stored that way would leave the page dead offline. Store the body plainly.
function plain(res) {
  if (!res.redirected) return res;
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // An incomplete release must not replace the last working offline version.
      return Promise.all(PRECACHE.map(function (url) {
        return fetch(new Request(url, { cache: "reload" })).then(
          function (res) {
            if (!res || !res.ok) {
              throw new Error("Missing offline asset: " + url);
            }
            return cache.put(url, plain(res));
          },
        );
      }));
    }).catch(function (error) {
      return caches.delete(CACHE).then(function () {
        throw error;
      });
    }),
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE && k.startsWith("pop-cache-")) return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    }),
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;

  var url = new URL(req.url);
  var sameOrigin = url.origin === self.location.origin;

  // Bypass cache for dynamic server routes
  if (
    sameOrigin &&
    (url.pathname.startsWith("/dashboard") || url.pathname.startsWith("/api") ||
      url.pathname.startsWith("/login"))
  ) {
    return;
  }

  // App shell (same-origin): cache-first, fall back to network and cache it.
  if (sameOrigin) {
    e.respondWith(
      // A page is the same page whatever its query says: "placement.html?new=1"
      // must open offline from the stored "placement.html".
      caches.open(CACHE).then(function (cache) {
        return cache.match(req, { ignoreSearch: req.mode === "navigate" }).then(function (hit) {
          if (
            hit || req.mode !== "navigate" || url.pathname.endsWith("/") ||
            url.pathname.endsWith(".html")
          ) return hit;
          // Static Assets serves foo.html at /foo (and redirects /foo.html).
          // A bookmarked canonical URL must work offline, even on its first visit.
          var alias = new URL(url.href);
          alias.pathname += ".html";
          return cache.match(alias.href, { ignoreSearch: true });
        });
      }).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE).then(function (c) {
              c.put(req, copy);
            });
          }
          return res;
        }).catch(function () {
          // offline navigation fallback -> the hub
          if (req.mode === "navigate") {
            return caches.open(CACHE).then(function (cache) {
              return cache.match("index.html");
            });
          }
        });
      }),
    );
  }
  // Nothing on the site loads from another origin, so there is nothing to cache.
});
