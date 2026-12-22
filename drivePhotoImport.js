// drivePhotoImport.js: the rules behind "Bring pictures from the office drive"
// on the Field Photos page (SettyFieldPhotos.html). The page lists a project's
// PHOTOS folder on its region's network drive through the connector's
// drive-browse route, downloads the pictures of one folder and hands them to
// the normal upload form. It also shows them as thumbnails without copying
// them (bottom of this file). Nothing here touches the network.
// Tests: drivePhotoImport.test.mjs. Plain script (not a module): the page
// loads it with <script src> and bumps ?v= when this file changes.
(function (root) {
  var DRIVE_PHOTO_IMPORT_VERSION = "2";
  // Pictures are held in the browser until they are uploaded, so they come in
  // batches: a folder of 400 phone pictures is 1.5 GB.
  var DRIVE_PHOTO_BATCH = 100;

  var PICTURE_RE = /\.(jpe?g|png|webp|heic|heif)$/i;
  var VIDEO_RE = /\.(mp4|mov|avi|m4v|mkv|webm)$/i;
  var MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif" };

  function isDrivePicture(name) { return PICTURE_RE.test(String(name || "")); }
  function isDriveVideo(name) { return VIDEO_RE.test(String(name || "")); }
  function drivePictureMime(name) {
    var m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
    return (m && MIME[m[1].toLowerCase()]) || "application/octet-stream";
  }

  // rows: what pms_project_drive_folders / pms_ca_drive_files return for one
  // project ({ drive, folder }, folder being share-relative, e.g.
  // "SAP/2019/SAPX196006.00/02-SAPX196006.00_PM/05-Meeting Minutes").
  // Returns the project's own folder on each drive: the path up to and
  // including the FIRST segment that carries the project number.
  // [{ drive, folder }], no repeats. The file index holds no pictures, so a
  // PHOTOS folder with nothing but pictures has no row of its own: the project
  // folder is found from any other row and listed live.
  function driveProjectRoots(rows, projectNumber) {
    var pn = String(projectNumber || "").trim().toLowerCase();
    var out = [], seen = {};
    if (!pn) return out;
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || !r.folder) return;
      var segs = String(r.folder).replace(/^\/+|\/+$/g, "").split("/");
      var at = -1;
      for (var i = 0; i < segs.length; i++) { if (segs[i].toLowerCase().indexOf(pn) !== -1) { at = i; break; } }
      if (at < 1) return; // the route needs a path of two segments or more
      var folder = segs.slice(0, at + 1).join("/");
      var drive = String(r.drive || "").trim();
      var key = drive.toLowerCase() + "|" + folder.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({ drive: drive, folder: folder });
    });
    return out;
  }

  // Of a project folder's subfolders ({ name, folder }), the ones that hold
  // pictures by name: "05-SAPX196006.00_PHOTOS", "Site Pictures".
  function drivePhotoFolders(folders) {
    return (Array.isArray(folders) ? folders : []).filter(function (f) {
      return f && /photo|picture|\bpics?\b/i.test(String(f.name || "").replace(/_/g, " "));
    });
  }

  // The date a folder was named for, as YYYY-MM-DD, or "". Reads the LAST
  // segment only: "2024-03-15 Site Visit", "20240315", "03-15-2024 walk",
  // "3.15.24". A two-digit year is 20xx. Not a date -> "".
  function drivePhotoFolderDate(folder) {
    var name = String(folder || "").replace(/\/+$/, "").split("/").pop() || "";
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var ok = function (y, m, d) {
      if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return "";
      var dt = new Date(Date.UTC(y, m - 1, d));
      return dt.getUTCMonth() === m - 1 ? y + "-" + pad(m) + "-" + pad(d) : "";
    };
    var m = /(?:^|\D)(20\d{2})[-._ ]?(\d{2})[-._ ]?(\d{2})(?:\D|$)/.exec(name);
    if (m) { var a = ok(+m[1], +m[2], +m[3]); if (a) return a; }
    m = /(?:^|\D)(\d{1,2})[-._](\d{1,2})[-._](20\d{2}|\d{2})(?:\D|$)/.exec(name);
    if (m) return ok(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
    return "";
  }

  // files: a drive-browse listing's files. Returns what the page shows:
  // { pictures, videos, other, bytes, batches: [{ from, to, files, bytes }] }.
  function drivePhotoPlan(files, batchSize) {
    var size = Math.max(1, Number(batchSize) || DRIVE_PHOTO_BATCH);
    var list = Array.isArray(files) ? files.filter(function (f) { return f && f.name; }) : [];
    var pictures = list.filter(function (f) { return isDrivePicture(f.name); });
    var videos = list.filter(function (f) { return isDriveVideo(f.name); }).length;
    var sum = function (a) { return a.reduce(function (n, f) { return n + (Number(f.size) || 0); }, 0); };
    var batches = [];
    for (var i = 0; i < pictures.length; i += size) {
      var part = pictures.slice(i, i + size);
      batches.push({ from: i + 1, to: i + part.length, files: part, bytes: sum(part) });
    }
    return { pictures: pictures, videos: videos, other: list.length - pictures.length - videos, bytes: sum(pictures), batches: batches };
  }

  // ---- Thumbnails of pictures that stay on the drive ----
  // The drive makes no thumbnails (SharePoint does), so the page makes one the
  // first time a picture is shown and keeps it in the private Storage bucket
  // `drive-photo-thumbs`. Longest side, in pixels:
  var DRIVE_PHOTO_THUMB_PX = 320;

  // A short, stable name for a string (cyrb53 twice, 28 hex characters). Not
  // a security feature: it only turns a drive path into a safe Storage key.
  function drivePhotoHash(str) {
    var one = function (seed) {
      var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
      for (var i = 0; i < str.length; i++) {
        var ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
      return ("00000000000000" + n.toString(16)).slice(-14);
    };
    str = String(str == null ? "" : str);
    return one(0) + one(0x9e3779b1);
  }

  // Where one drive picture's thumbnail is kept:
  //   <projectId>/<hash of drive and folder>/<hash of name, size, date>.jpg
  // The project id comes first because the bucket's rule reads it: a person
  // sees a thumbnail only if they may see that project. A picture replaced on
  // the drive (new size or date) gets a new thumbnail. "" = do not keep one
  // (no usable project id or file name).
  function drivePhotoThumbPath(projectId, drive, folder, file) {
    var pid = String(projectId == null ? "" : projectId).trim();
    var name = String((file && file.name) || "").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(pid) || !name) return "";
    var where = String(drive || "").trim().toLowerCase() + "|" + String(folder || "").replace(/^\/+|\/+$/g, "").toLowerCase();
    var what = name.toLowerCase() + "|" + (Number(file.size) || 0) + "|" + String(file.modified || "");
    return pid + "/" + drivePhotoHash(where) + "/" + drivePhotoHash(what) + ".jpg";
  }

  // The thumbnail's size for a picture of w x h: the longest side becomes
  // `max`, the shape is kept, and a small picture is never enlarged.
  function drivePhotoThumbSize(w, h, max) {
    w = Number(w) || 0; h = Number(h) || 0;
    var m = Math.max(1, Number(max) || DRIVE_PHOTO_THUMB_PX);
    if (w <= 0 || h <= 0) return { w: 0, h: 0 };
    var k = Math.min(1, m / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  root.DRIVE_PHOTO_IMPORT_VERSION = DRIVE_PHOTO_IMPORT_VERSION;
  root.DRIVE_PHOTO_THUMB_PX = DRIVE_PHOTO_THUMB_PX;
  root.drivePhotoHash = drivePhotoHash;
  root.drivePhotoThumbPath = drivePhotoThumbPath;
  root.drivePhotoThumbSize = drivePhotoThumbSize;
  root.DRIVE_PHOTO_BATCH = DRIVE_PHOTO_BATCH;
  root.isDrivePicture = isDrivePicture;
  root.drivePictureMime = drivePictureMime;
  root.driveProjectRoots = driveProjectRoots;
  root.drivePhotoFolders = drivePhotoFolders;
  root.drivePhotoFolderDate = drivePhotoFolderDate;
  root.drivePhotoPlan = drivePhotoPlan;
})(typeof globalThis !== "undefined" ? globalThis : this);
