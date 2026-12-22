// drivePhotoThumbs.js: pictures on the office drive, shown as thumbnails
// without copying them. Shared by SettyFieldPhotos.html ("Pictures on the
// office drive", the Gallery's "Office drive" button) and SiteReport.html
// (the photo picker's "Office drive" view). The naming rules are in
// drivePhotoImport.js, which must be loaded first.
//
// How it works: a project's PHOTOS folder on its region's network drive is
// listed live through the connector's drive-browse route (as the signed-in
// person, read-only, no VPN), which answers with a signed 15-minute link per
// file. The drive makes no thumbnails (SharePoint does), so the first browser
// to show a picture downloads it once, shrinks it and keeps the result in the
// private Storage bucket `drive-photo-thumbs`; everyone after reads that.
//
// Tests: drivePhotoThumbs.test.mjs. Plain script (not a module): each page
// loads it with <script src> and bumps ?v= when this file changes.
(function (root) {
  var DRIVE_PHOTO_THUMBS_VERSION = "3";
  var BUCKET = "drive-photo-thumbs";
  // Same file and hash as the <script> tag in SettyFieldPhotos.html.
  var HEIC_LIB_URL = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
  var HEIC_LIB_HASH = "sha384-OTofQ0MEeiSgh62havBcemCIK0gqj809wX6UA0uPISNMRnR6NZyCdGzX3SbLrgwL";
  var LINK_FRESH_MS = 12 * 60 * 1000;      // links last 15 minutes
  var MAX_PREVIEW_BYTES = 60 * 1024 * 1024; // larger pictures get no preview

  // cfg: { supabaseUrl, apiKey, token() -> the session's access token,
  //        ready: a promise that settles once sign-in has been restored,
  //        report(err, what): optional, called once if previews cannot be kept }
  function createDrivePhotoThumbs(cfg) {
    var urls = new Map();     // key -> blob: URL of a preview already on hand
    var failed = new Set();   // pictures this browser could not read
    var saveWarned = false;
    var browseUrl = cfg.supabaseUrl + "/functions/v1/pms-mcp/drive-browse";

    function headers(extra) {
      var h = { "apikey": cfg.apiKey, "Authorization": "Bearer " + cfg.token() };
      for (var k in (extra || {})) h[k] = extra[k];
      return h;
    }
    async function post(url, body) {
      await cfg.ready;
      var res = await fetch(url, { method: "POST", headers: headers({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
      var j = await res.json().catch(function () { return null; });
      if (!res.ok || !j || j.error) throw new Error((j && (j.error || j.message)) || ("the request answered " + res.status));
      return j;
    }
    // One folder's listing: { folders: [{ name, folder }], files: [{ name,
    // size, modified, url }], truncated, at }.
    async function browse(projectNumber, drive, folder) {
      var j = await post(browseUrl, { projectNumber: projectNumber, drive: drive, folder: folder });
      j.at = Date.now();
      return j;
    }
    // The project's folder(s) on the drive and the PHOTOS / Pictures folders
    // inside: { roots: [{ drive, folder }], found: [{ drive, folder, name }] }.
    // The file index holds no pictures, so the PHOTOS folder itself may not
    // be in it: any indexed folder of the project gives the project's folder,
    // and that one is listed live. `stale()` lets a caller abandon the walk.
    async function photoFolders(projectNumber, stale) {
      var gone = function () { return !!(stale && stale()); };
      // A project can keep its files under ANOTHER number on the drive
      // (project.driveNumber, e.g. a package filed in the .00 project's
      // folder). The two functions below already answer for that number; the
      // project's folder is then the path segment that carries IT, not the
      // project's own number. Every later call still sends the project's own
      // number: the connector's gate accepts both. An older database without
      // the function answers 404, and the project's own number is used.
      var onDrive = projectNumber;
      try {
        var n = await post(cfg.supabaseUrl + "/rest/v1/rpc/pms_project_drive_number", { p_project_number: projectNumber });
        if (typeof n === "string" && n.trim()) onDrive = n.trim();
      } catch (e) { /* the project's own number */ }
      var rows = await post(cfg.supabaseUrl + "/rest/v1/rpc/pms_project_drive_folders", { p_project_number: projectNumber });
      var roots = root.driveProjectRoots(rows, onDrive);
      if (!roots.length) {
        rows = await post(cfg.supabaseUrl + "/rest/v1/rpc/pms_ca_drive_files", { p_project_number: projectNumber });
        roots = root.driveProjectRoots(rows, onDrive);
      }
      var found = [];
      for (var i = 0; i < roots.length && !gone(); i++) {
        var r = roots[i];
        var listing = await browse(projectNumber, r.drive, r.folder);
        root.drivePhotoFolders(listing.folders).forEach(function (f) { found.push({ drive: r.drive, folder: f.folder, name: f.name }); });
      }
      return { roots: roots, found: found };
    }
    // ctx: { number, drive, folder, listing, projectId }. The signed link for
    // one picture, from a listing no older than the links (ctx.listing is
    // replaced when it has aged).
    async function freshUrl(ctx, name) {
      if (Date.now() - ctx.listing.at > LINK_FRESH_MS) ctx.listing = await browse(ctx.number, ctx.drive, ctx.folder);
      var hit = (ctx.listing.files || []).find(function (x) { return x.name === name; });
      if (!hit) throw new Error("no longer in the drive folder");
      return hit.url;
    }
    // The full picture's bytes.
    async function fullBlob(ctx, file) {
      var res = await fetch(await freshUrl(ctx, file.name));
      if (!res.ok) {
        var j = await res.json().catch(function () { return null; });
        throw new Error((j && j.error) || ("the drive answered " + res.status));
      }
      return res.blob();
    }
    function keyFor(ctx, file) {
      return root.drivePhotoThumbPath(ctx.projectId, ctx.drive, ctx.folder, file)
        || (ctx.drive + "|" + ctx.folder + "|" + file.name + "|" + file.size);
    }
    // A blob: URL of the picture's preview: the kept one, else made now from
    // the full picture and kept for the next person. Throws when this browser
    // cannot read the picture (a damaged file, a HEIC that will not convert).
    async function thumbFor(ctx, file) {
      var path = root.drivePhotoThumbPath(ctx.projectId, ctx.drive, ctx.folder, file);
      var key = keyFor(ctx, file);
      if (urls.has(key)) return urls.get(key);
      if (failed.has(key)) throw new Error("this browser cannot read this picture");
      await cfg.ready;
      if (path) {
        try {
          var kept = await fetch(cfg.supabaseUrl + "/storage/v1/object/authenticated/" + BUCKET + "/" + path, { headers: headers() });
          if (kept.ok) {
            var keptUrl = URL.createObjectURL(await kept.blob());
            urls.set(key, keptUrl);
            return keptUrl;
          }
        } catch (e) { /* not kept yet, or Storage is unreachable: make it below */ }
      }
      if ((Number(file.size) || 0) > MAX_PREVIEW_BYTES) { failed.add(key); throw new Error("too large to preview"); }
      var full = await fullBlob(ctx, file);
      var small;
      try { small = await shrink(full, file.name, root.DRIVE_PHOTO_THUMB_PX, 0.72); }
      catch (e) {
        failed.add(key);
        throw new Error(/\.hei[cf]$/i.test(file.name)
          ? "This iPhone (HEIC) picture could not be converted for a preview. The picture itself is fine: download it to see it."
          : "this browser cannot read this picture");
      }
      var url = URL.createObjectURL(small);
      urls.set(key, url);
      if (path) {
        // Kept for everyone else. A failure costs nothing now (the preview is
        // on screen) but means it is made again next time: reported once.
        fetch(cfg.supabaseUrl + "/storage/v1/object/" + BUCKET + "/" + path, {
          method: "POST", headers: headers({ "Content-Type": "image/jpeg" }), body: small,
        }).then(async function (up) {
          if (up.ok || up.status === 409) return;
          var t = await up.text().catch(function () { return ""; });
          if (/exist|duplicate/i.test(t)) return; // someone else kept it first
          throw new Error("Storage answered " + up.status);
        }).catch(function (e) {
          if (saveWarned) return;
          saveWarned = true;
          if (typeof console !== "undefined") console.warn("[drive photos] preview not kept:", e.message);
          if (cfg.report) cfg.report(e, "drive photo preview: save");
        });
      }
      return url;
    }
    // A picture shrunk to a JPEG whose longest side is at most maxPx, turned
    // the way the camera held it (both decoders read the picture's own
    // orientation). Needs a browser (canvas).
    // HEIC (iPhone) pictures: only Safari reads them, so elsewhere the picture
    // is first converted by the heic2any library, fetched the first time one
    // is met (1.3 MB, so pages do not load it up front; the hash pins its bytes).
    async function shrink(blob, name, maxPx, quality) {
      try { return await shrinkOnce(blob, name, maxPx, quality); }
      catch (e) {
        if (!/\.hei[cf]$/i.test(String(name || ""))) throw e;
        var jpeg = await heicToJpeg(blob);
        return shrinkOnce(jpeg, String(name).replace(/\.hei[cf]$/i, ".jpg"), maxPx, quality);
      }
    }
    var heicLib = null;
    function loadHeicLib() {
      if (typeof root.heic2any === "function") return Promise.resolve();
      if (typeof document === "undefined") return Promise.reject(new Error("no converter"));
      if (!heicLib) {
        heicLib = new Promise(function (resolve, reject) {
          var el = document.createElement("script");
          el.src = HEIC_LIB_URL; el.integrity = HEIC_LIB_HASH; el.crossOrigin = "anonymous";
          el.onload = function () { resolve(); };
          el.onerror = function () { heicLib = null; reject(new Error("the HEIC converter did not load")); };
          document.head.appendChild(el);
        });
      }
      return heicLib;
    }
    async function heicToJpeg(blob) {
      await loadHeicLib();
      var out = await root.heic2any({ blob: new Blob([blob], { type: "image/heic" }), toType: "image/jpeg", quality: 0.9 });
      if (Array.isArray(out)) out = out[0];
      if (!out) throw new Error("not readable");
      return out;
    }
    async function shrinkOnce(blob, name, maxPx, quality) {
      var typed = blob.type && blob.type.indexOf("image/") === 0 ? blob : new Blob([blob], { type: root.drivePictureMime(name) });
      var src = null, w = 0, h = 0, done = function () {};
      if (typeof createImageBitmap === "function") {
        try {
          var bmp = await createImageBitmap(typed);
          src = bmp; w = bmp.width; h = bmp.height;
          done = function () { if (bmp.close) bmp.close(); };
        } catch (e) { src = null; }
      }
      if (!src) {
        var objUrl = URL.createObjectURL(typed);
        done = function () { URL.revokeObjectURL(objUrl); };
        src = await new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () { resolve(img); };
          img.onerror = function () { done(); reject(new Error("not readable")); };
          img.src = objUrl;
        });
        w = src.naturalWidth; h = src.naturalHeight;
      }
      try {
        var size = root.drivePhotoThumbSize(w, h, maxPx);
        if (!size.w || !size.h) throw new Error("not readable");
        var canvas = document.createElement("canvas");
        canvas.width = size.w; canvas.height = size.h;
        canvas.getContext("2d").drawImage(src, 0, 0, size.w, size.h);
        var out = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/jpeg", quality); });
        if (!out) throw new Error("not readable");
        return out;
      } finally { done(); }
    }

    return { urls: urls, post: post, browse: browse, photoFolders: photoFolders, freshUrl: freshUrl,
             fullBlob: fullBlob, keyFor: keyFor, thumbFor: thumbFor, shrink: shrink };
  }

  root.DRIVE_PHOTO_THUMBS_VERSION = DRIVE_PHOTO_THUMBS_VERSION;
  root.createDrivePhotoThumbs = createDrivePhotoThumbs;
})(typeof globalThis !== "undefined" ? globalThis : this);
