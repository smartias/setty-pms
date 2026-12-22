// drivePhotoThumbs.js: drive pictures listed and previewed without copying
// them (Field Photos and the Site Report photo picker).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (f) => fs.readFileSync(new URL("./" + f, import.meta.url), "utf8");

// A page's worth of globals with a scripted fetch. `routes` maps a URL part
// to a function(url, init) returning { status, json?, blob? }.
function load(routes, now) {
  const calls = [];
  const g = {
    Map, Set, Promise, JSON, Error, Number, String, Date: { now: () => now.t, parse: Date.parse },
    console: { warn() {} },
    URL: { createObjectURL: (b) => "blob:" + (b && b.tag) },
    fetch: async (url, init) => {
      calls.push({ url, init });
      const key = Object.keys(routes).find((k) => url.includes(k));
      const r = key ? await routes[key](url, init || {}) : { status: 404, json: { error: "no route" } };
      return {
        ok: r.status >= 200 && r.status < 300, status: r.status,
        json: async () => { if (r.json === undefined) throw new Error("not json"); return r.json; },
        text: async () => JSON.stringify(r.json ?? ""),
        blob: async () => r.blob,
      };
    },
  };
  vm.runInNewContext(read("drivePhotoImport.js"), g);
  vm.runInNewContext(read("drivePhotoThumbs.js"), g);
  const reported = [];
  const api = g.createDrivePhotoThumbs({
    supabaseUrl: "https://sb.test", apiKey: "KEY", token: () => "TOKEN", ready: Promise.resolve(),
    report: (e, what) => reported.push(what + ": " + e.message),
  });
  return { g, api, calls, reported };
}
const FILE = { name: "IMG_1.JPG", size: 4000000, modified: "2024-03-15T14:00:00Z" };
const listing = (at, tag = "a") => ({ folders: [], files: [{ ...FILE, url: "https://files.test/" + tag }], at });

test("the project's PHOTOS folders are found from the index and a live listing", async () => {
  const now = { t: 1000 };
  const { api, calls } = load({
    "rpc/pms_project_drive_folders": () => ({ status: 200, json: [] }),
    "rpc/pms_ca_drive_files": () => ({ status: 200, json: [{ drive: "N", folder: "SAP/2019/X1.00/70-CA/8. RFIs" }] }),
    "drive-browse": (url, init) => {
      assert.equal(JSON.parse(init.body).folder, "SAP/2019/X1.00");
      return { status: 200, json: { folders: [{ name: "05-X1.00_PHOTOS", folder: "SAP/2019/X1.00/05-X1.00_PHOTOS" }, { name: "01-Design", folder: "SAP/2019/X1.00/01-Design" }], files: [] } };
    },
  }, now);
  const r = await api.photoFolders("X1.00");
  assert.deepEqual(JSON.parse(JSON.stringify(r)), {
    roots: [{ drive: "N", folder: "SAP/2019/X1.00" }],
    found: [{ drive: "N", folder: "SAP/2019/X1.00/05-X1.00_PHOTOS", name: "05-X1.00_PHOTOS" }],
  });
  // Every call carries the person's sign-in, never the bare key alone.
  for (const c of calls) assert.equal(c.init.headers.Authorization, "Bearer TOKEN");
});

test("a project filed under another number on the drive finds that folder", async () => {
  const { api, calls } = load({
    "rpc/pms_project_drive_number": () => ({ status: 200, json: "x1.00" }),
    "rpc/pms_project_drive_folders": () => ({ status: 200, json: [{ drive: "N", folder: "SAP/2025/X1.00/02-X1.00_PM/03-Correspondences" }] }),
    "drive-browse": (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.folder, "SAP/2025/X1.00");
      assert.equal(body.projectNumber, "X1.01", "the connector is still asked as the project itself");
      return { status: 200, json: { folders: [{ name: "05-X1.00_PHOTOS", folder: "SAP/2025/X1.00/05-X1.00_PHOTOS" }], files: [] } };
    },
  }, { t: 0 });
  const r = await api.photoFolders("X1.01");
  assert.deepEqual(JSON.parse(JSON.stringify(r.found)), [{ drive: "N", folder: "SAP/2025/X1.00/05-X1.00_PHOTOS", name: "05-X1.00_PHOTOS" }]);
  assert.ok(calls.some(c => /pms_project_drive_number/.test(c.url)));
});

test("a refused listing is an error with the connector's own words", async () => {
  const { api } = load({ "drive-browse": () => ({ status: 404, json: { error: "That folder was not found on the drive for this project." } }) }, { t: 0 });
  await assert.rejects(api.browse("X1.00", "N", "a/b"), /was not found on the drive/);
});

test("a link is reused while fresh and the folder is listed again once it has aged", async () => {
  const now = { t: 0 };
  let lists = 0;
  const { api } = load({ "drive-browse": () => { lists++; return { status: 200, json: listing(0, "new") }; } }, now);
  const ctx = { number: "X1.00", drive: "N", folder: "a/b", listing: listing(0, "old"), projectId: "ab12cd34" };
  now.t = 11 * 60 * 1000;
  assert.equal(await api.freshUrl(ctx, "IMG_1.JPG"), "https://files.test/old");
  assert.equal(lists, 0);
  now.t = 13 * 60 * 1000;
  assert.equal(await api.freshUrl(ctx, "IMG_1.JPG"), "https://files.test/new");
  assert.equal(lists, 1);
  await assert.rejects(api.freshUrl(ctx, "gone.jpg"), /no longer in the drive folder/);
});

test("a kept preview is read from the private bucket and the picture is not downloaded", async () => {
  const now = { t: 0 };
  const { g, api, calls } = load({
    "/storage/v1/object/authenticated/drive-photo-thumbs/": () => ({ status: 200, blob: { tag: "kept" } }),
    "files.test": () => { throw new Error("the full picture must not be fetched"); },
  }, now);
  const ctx = { number: "X1.00", drive: "N", folder: "a/b", listing: listing(0), projectId: "ab12cd34" };
  assert.equal(await api.thumbFor(ctx, FILE), "blob:kept");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith("/drive-photo-thumbs/" + g.drivePhotoThumbPath("ab12cd34", "N", "a/b", FILE)));
  assert.equal(calls[0].init.headers.Authorization, "Bearer TOKEN");
  // The second ask is answered from memory.
  assert.equal(await api.thumbFor(ctx, FILE), "blob:kept");
  assert.equal(calls.length, 1);
  assert.equal(api.urls.get(api.keyFor(ctx, FILE)), "blob:kept");
});

test("a picture too large to preview is refused without downloading it, once", async () => {
  const { api, calls } = load({ "/storage/": () => ({ status: 400, json: { error: "not found" } }) }, { t: 0 });
  const big = { ...FILE, size: 61 * 1024 * 1024 };
  const ctx = { number: "X1.00", drive: "N", folder: "a/b", listing: { folders: [], files: [{ ...big, url: "https://files.test/big" }], at: 0 }, projectId: "ab12cd34" };
  await assert.rejects(api.thumbFor(ctx, big), /too large to preview/);
  await assert.rejects(api.thumbFor(ctx, big), /cannot read this picture/);
  assert.equal(calls.filter((c) => c.url.includes("files.test")).length, 0);
  assert.equal(calls.length, 1);
});

test("the full picture's download reports the drive's own refusal", async () => {
  const { api } = load({ "files.test": () => ({ status: 403, json: { error: "This link has expired." } }) }, { t: 0 });
  const ctx = { number: "X1.00", drive: "N", folder: "a/b", listing: listing(0), projectId: "ab12cd34" };
  await assert.rejects(api.fullBlob(ctx, FILE), /link has expired/);
});

test("every page that shows drive pictures loads the two helpers, import rules first, with the versions the files carry", () => {
  const g = {};
  vm.runInNewContext(read("drivePhotoImport.js"), g);
  vm.runInNewContext(read("drivePhotoThumbs.js"), g);
  for (const page of ["SettyFieldPhotos.html", "SiteReport.html", "SettyPMS.html"]) {
    const html = read(page);
    const a = /<script src="drivePhotoImport\.js\?v=([^"]+)"><\/script>/.exec(html);
    const b = /<script src="drivePhotoThumbs\.js\?v=([^"]+)"><\/script>/.exec(html);
    assert.ok(a && b, page + " loads both helpers");
    assert.equal(a[1], g.DRIVE_PHOTO_IMPORT_VERSION, page);
    assert.equal(b[1], g.DRIVE_PHOTO_THUMBS_VERSION, page);
    assert.ok(a.index < b.index, page + ": drivePhotoImport.js comes first");
    // No page keeps its own copy of the shared code.
    assert.ok(!/storage\/v1\/object\/authenticated\/"? ?\+? ?"?drive-photo-thumbs/.test(html) && !html.includes("drive-photo-thumbs/"), page + " reads previews only through drivePhotoThumbs.js");
  }
});

test("the HEIC converter is the same pinned file Field Photos loads", () => {
  const js = fs.readFileSync(new URL("./drivePhotoThumbs.js", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("./SettyFieldPhotos.html", import.meta.url), "utf8");
  const url = /HEIC_LIB_URL = "([^"]+)"/.exec(js)[1];
  const hash = /HEIC_LIB_HASH = "([^"]+)"/.exec(js)[1];
  assert.ok(page.includes(`src="${url}" integrity="${hash}"`), "change the URL and hash in both places");
});

