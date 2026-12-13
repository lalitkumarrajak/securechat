// A receipt screenshot's text, read on this device with Tesseract (the picture never leaves it). Its
// files are Sanga's own (the engine in this app's build, the English model at /apps/split/ocr/, see
// vite.config.ts), downloaded only the first time a screenshot is shared to Split; the model is then
// kept in the browser's storage, so the next one reads without downloading it again.

const abs = (u: string) => new URL(u, location.href).href;

/** The text in a picture, or '' when it can't be read here. */
export async function ocr(image: Blob): Promise<string> {
  try {
    const [{ createWorker }, worker, core] = await Promise.all([
      import('tesseract.js'),
      import('tesseract.js/dist/worker.min.js?url'),
      import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'),
    ]);
    const w = await createWorker('eng', 1 /* LSTM only */, {
      workerPath: abs(worker.default), corePath: abs(core.default),
      langPath: abs(import.meta.env.BASE_URL + 'ocr'), gzip: false, workerBlobURL: false,
    });
    try {
      const { data } = await w.recognize(image, {}, { blocks: true });
      if (!data.blocks) return data.text ?? '';
      return data.blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => l.words.map((wd) => withRupee(wd.symbols)).join(' ')))).join('\n');
    } finally { void w.terminate(); }
  } catch { return ''; }
}

/** The English model doesn't know "₹": in a word that is only an amount it reads it as a digit ("₹500"
 *  comes out "3500"), one it is clearly less sure of than the digits after it. That one goes back to ₹. */
export function withRupee(syms: { text: string; confidence: number }[]): string {
  const text = syms.map((s) => s.text).join('');
  // An amount (not a transaction id or a date): up to 7 digits before the paise.
  if (!/^\d[\d,]*(\.\d{1,2})?$/.test(text) || text.split('.')[0].replace(/,/g, '').length > 7) return text;
  const rest = syms.slice(1).filter((s) => /\d/.test(s.text));
  if (rest.length < 2) return text;
  const sure = rest.reduce((a, s) => a + s.confidence, 0) / Math.max(1, rest.length);
  return syms[0].confidence < 96 && sure - syms[0].confidence >= 4 ? '₹' + text.slice(1) : text;
}
