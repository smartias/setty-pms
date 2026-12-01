// Probe v3: PDFium (npm wasm, works) + imagescript Deno-native build for PNG encode.
// (Retired. The fixed URL key that gated it is redacted; see ../README.md.)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const TEST_KEY = "<redacted>";

Deno.serve(async (req) => {
  const params = new URL(req.url).searchParams;
  if (params.get("key") !== TEST_KEY) return new Response("nope", { status: 401 });
  const s: Record<string, unknown> = {};
  try {
    s.step = "import-pdfium";
    const { PDFiumLibrary } = await import("@hyzyla/pdfium");
    s.step = "import-imagescript";
    const { Image } = await import("imagescript");
    s.step = "fetch";
    const pdfUrl = params.get("pdf") || "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf";
    const pdfBytes = new Uint8Array(await (await fetch(pdfUrl)).arrayBuffer());
    s.pdfBytes = pdfBytes.length;
    s.step = "pdfium-init";
    const library = await PDFiumLibrary.init();
    s.step = "render";
    const document = await library.loadDocument(pdfBytes);
    const page = document.getPage(0);
    const image = await page.render({ scale: 2, render: "bitmap" });
    s.width = image.width; s.height = image.height;
    s.step = "png-encode";
    const img = new Image(image.width, image.height);
    img.bitmap.set(image.data);
    const png = await img.encode();
    s.pngBytes = png.length;
    s.isPng = png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
    try { document.destroy(); library.destroy(); } catch {}
    return Response.json({ ok: true, ...s });
  } catch (e) {
    return Response.json({ ok: false, failedAt: s.step, error: String((e as any)?.message ?? e), stack: String((e as any)?.stack ?? "").slice(0, 600) }, { status: 200 });
  }
});
