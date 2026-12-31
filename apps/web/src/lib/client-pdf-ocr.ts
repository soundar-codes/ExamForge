"use client";

export type OcrLang = "eng" | "tam" | "eng+tam";

export interface OcrProgress {
  stage: "loading" | "extracting" | "ocr" | "parsing";
  pct: number;
  detail: string;
}

const PDFJS_CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
const PDFJS_WORKER_CDN = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js";

/**
 * Lazy-loaded, zero-cost, Web-Worker browser OCR for scanned and mixed PDFs.
 * Supports English ("eng"), Tamil ("tam"), and bilingual ("eng+tam").
 * Loaded ONLY when the server indicates a PDF lacks selectable text.
 */
export async function runBrowserPdfOcr(opts: {
  file: File;
  lang: OcrLang;
  signal: AbortSignal;
  onProgress: (p: OcrProgress) => void;
}): Promise<string> {
  const { file, lang, signal, onProgress } = opts;

  const checkAbort = () => {
    if (signal.aborted) {
      throw new DOMException("OCR cancelled by user.", "AbortError");
    }
  };

  onProgress({ stage: "loading", pct: 5, detail: "Loading browser PDF reader..." });
  checkAbort();

  const pdfjs = (await import(/* webpackIgnore: true */ PDFJS_CDN)) as {
    GlobalWorkerOptions: { workerSrc: string };
    getDocument: (params: { data: Uint8Array }) => {
      promise: Promise<{
        numPages: number;
        getPage: (n: number) => Promise<{
          getTextContent: () => Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
          getViewport: (o: { scale: number }) => { width: number; height: number };
          render: (p: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => { promise: Promise<void> };
        }>;
        destroy: () => Promise<void>;
      }>;
    };
  };
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;

  const bytes = new Uint8Array(await file.arrayBuffer());
  checkAbort();

  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pageTexts: string[] = [];
  const pagesNeedingOcr: number[] = [];

  try {
    for (let p = 1; p <= doc.numPages; p++) {
      checkAbort();
      onProgress({
        stage: "extracting",
        pct: 10 + Math.round((p / doc.numPages) * 20),
        detail: `Checking selectable text on page ${p} of ${doc.numPages}...`,
      });
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const txt = tc.items.map((it) => `${it.str || ""}${it.hasEOL ? "\n" : " "}`).join("").trim();
      pageTexts.push(txt);
      if (txt.length < 25) {
        pagesNeedingOcr.push(p);
      }
    }

    if (pagesNeedingOcr.length > 0) {
      onProgress({
        stage: "loading",
        pct: 32,
        detail: `Loading Tesseract OCR engine (${lang === "eng+tam" ? "English + Tamil" : lang === "tam" ? "Tamil" : "English"})...`,
      });
      checkAbort();

      const tesseractMod = (await import(/* webpackIgnore: true */ TESSERACT_CDN)) as {
        createWorker: (
          langs: string,
          oem?: number,
          opts?: { logger?: (m: { status?: string; progress?: number }) => void }
        ) => Promise<{
          recognize: (canvas: HTMLCanvasElement) => Promise<{ data: { text: string } }>;
          terminate: () => Promise<void>;
        }>;
      };

      const worker = await tesseractMod.createWorker(lang, 1, {
        logger: (m) => {
          if (m?.status === "recognizing text" && typeof m.progress === "number") {
            // Live intra-page progress
            onProgress({
              stage: "ocr",
              pct: Math.min(92, 35 + Math.round(m.progress * 55)),
              detail: `Recognizing text (${Math.round(m.progress * 100)}%)...`,
            });
          }
        },
      });

      try {
        for (let idx = 0; idx < pagesNeedingOcr.length; idx++) {
          checkAbort();
          const pageNum = pagesNeedingOcr[idx];
          onProgress({
            stage: "ocr",
            pct: Math.min(92, 35 + Math.round((idx / pagesNeedingOcr.length) * 55)),
            detail: `Running OCR on scanned page ${pageNum} (${idx + 1}/${pagesNeedingOcr.length})...`,
          });
          const page = await doc.getPage(pageNum);
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          await page.render({ canvasContext: ctx, viewport }).promise;
          checkAbort();
          const res = await worker.recognize(canvas);
          pageTexts[pageNum - 1] = (res?.data?.text || "").trim();
        }
      } finally {
        await worker.terminate().catch(() => {});
      }
    }
  } finally {
    await doc.destroy().catch(() => {});
  }

  onProgress({ stage: "parsing", pct: 95, detail: "Structuring questions and validating fields..." });
  return pageTexts.filter(Boolean).join("\n\n").trim();
}
