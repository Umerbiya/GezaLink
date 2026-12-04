/**
 * `billing` — the invoice as a PDF, in English or Amharic (S4.7, spec monetization §2).
 *
 * Server side only, and only the `invoice.render` job calls it (`apps/api/src/jobs/render-invoice.ts`): it reads font files from
 * `packages/api/assets/fonts`, which a Next bundle does not carry, so it is not exported from `index.ts` and no Server Action
 * imports it. The input is the invoice row as `invoices.ts` reads it, which is a snapshot: rendering the same invoice twice gives
 * the same document, and a later edit of the company profile or the buyer's details never reaches it. A refund is not drawn on it:
 * the invoice is a tax document as issued, and the refund is on the order and in the console.
 *
 * Two Noto fonts (SIL OFL): Noto Sans for Latin and digits, Noto Sans Ethiopic for Amharic. A line may hold both (a listing title
 * typed in Amharic inside an English invoice), so text is cut into runs by script and each run uses its own font. A character
 * neither font has is printed as `?`, never dropped silently into a blank box.
 *
 * Dates are the calendar date in Addis Ababa, `YYYY-MM-DD` in both languages (the Ethiopian calendar is not attempted). Amounts have
 * thousands separators and two decimals. Catalog prices are VAT-inclusive, so the lines show gross and the totals block shows the
 * net, the VAT at the rate the invoice kept, and the total.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

import type { InvoiceLocale, InvoiceView } from './invoices';

// ---------------------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------------------

export interface InvoiceLabels {
  invoice: string;
  number: string;
  date: string;
  order: string;
  billedTo: string;
  tin: string;
  description: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  subtotal: string;
  vat: (ratePercent: string) => string;
  total: string;
  vatNote: string;
  paid: string;
  seller: string;
}

export const INVOICE_LABELS: Record<InvoiceLocale, InvoiceLabels> = {
  en: {
    invoice: 'INVOICE',
    number: 'Invoice no.',
    date: 'Date',
    order: 'Order reference',
    billedTo: 'Billed to',
    tin: 'TIN',
    description: 'Description',
    quantity: 'Qty',
    unitPrice: 'Unit price',
    amount: 'Amount',
    subtotal: 'Subtotal (excl. VAT)',
    vat: (r) => `VAT (${r}%)`,
    total: 'Total (incl. VAT)',
    vatNote: 'Prices include VAT. Amounts are in Ethiopian birr (ETB).',
    paid: 'Paid by bank transfer. Thank you.',
    seller: 'Seller',
  },
  am: {
    invoice: 'የታክስ ደረሰኝ',
    number: 'የደረሰኝ ቁጥር',
    date: 'ቀን',
    order: 'የትዕዛዝ ማጣቀሻ',
    billedTo: 'ደንበኛ',
    tin: 'የግብር ከፋይ መለያ ቁጥር (TIN)',
    description: 'መግለጫ',
    quantity: 'ብዛት',
    unitPrice: 'የአንዱ ዋጋ',
    amount: 'መጠን',
    subtotal: 'ንዑስ ድምር (ተ.እ.ታ ሳይጨምር)',
    vat: (r) => `ተጨማሪ እሴት ታክስ (${r}%)`,
    total: 'ጠቅላላ (ተ.እ.ታ ጨምሮ)',
    vatNote: 'ዋጋዎች ተጨማሪ እሴት ታክስን ያካትታሉ። መጠኖች በኢትዮጵያ ብር (ETB) ናቸው።',
    paid: 'በባንክ ዝውውር ተከፍሏል። እናመሰግናለን።',
    seller: 'ሻጭ',
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Pure formatting
// ---------------------------------------------------------------------------------------------------------------------

/** `'1150'` / `'1150.5'` → `'1,150.00'`. Anything that is not a plain decimal comes back unchanged (it is printed, not trusted). */
export function formatMoney(amount: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return amount;
  const whole = m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${m[1]}${whole}.${(m[3] ?? '').padEnd(2, '0').slice(0, 2)}`;
}

/** `'0.1500'` → `'15'`, `'0.0725'` → `'7.25'`. */
export function formatRatePercent(rate: string): string {
  const n = Math.round(Number(rate) * 10_000) / 100;
  return Number.isFinite(n) ? String(n) : rate;
}

/** The calendar date in Addis Ababa, `YYYY-MM-DD`. */
export function addisDate(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

const ETHIOPIC = /[ሀ-᎟ⶀ-⷟꬀-꬯]/;

/** Cuts text into runs of one script: Ethiopic characters (fidel and its punctuation), and everything else, spaces and digits included. */
export function scriptRuns(text: string): { text: string; ethiopic: boolean }[] {
  const runs: { text: string; ethiopic: boolean }[] = [];
  for (const ch of text) {
    const ethiopic = ETHIOPIC.test(ch);
    const last = runs[runs.length - 1];
    if (last && last.ethiopic === ethiopic) last.text += ch;
    else runs.push({ text: ch, ethiopic });
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------------------------------------------------

const FONT_DIR = fileURLToPath(new URL('../../../assets/fonts/', import.meta.url));
const fontBytes = new Map<string, Uint8Array>();
/** Read once per process: the job renders both languages of every invoice, and the files are half a megabyte each. */
const fontFile = (name: string): Uint8Array => {
  let b = fontBytes.get(name);
  if (!b) fontBytes.set(name, (b = readFileSync(`${FONT_DIR}${name}`)));
  return b;
};

interface Fonts {
  latin: PDFFont;
  latinBold: PDFFont;
  ethiopic: PDFFont;
  ethiopicBold: PDFFont;
}

interface Pen {
  fonts: Fonts;
  page: PDFPage;
}

function pick(fonts: Fonts, ethiopic: boolean, bold: boolean): PDFFont {
  return ethiopic ? (bold ? fonts.ethiopicBold : fonts.ethiopic) : bold ? fonts.latinBold : fonts.latin;
}

const charSets = new WeakMap<PDFFont, Set<number>>();

/** Replaces what the run's font cannot draw with `?`. The font's character set is thousands of entries: built once per font. */
function printable(font: PDFFont, text: string): string {
  let set = charSets.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charSets.set(font, set);
  }
  let out = '';
  for (const ch of text.replace(/[\r\n\t]+/g, ' ')) out += set.has(ch.codePointAt(0)!) ? ch : '?';
  return out;
}

function widthOf(fonts: Fonts, text: string, size: number, bold: boolean): number {
  let w = 0;
  for (const run of scriptRuns(text)) {
    const f = pick(fonts, run.ethiopic, bold);
    w += f.widthOfTextAtSize(printable(f, run.text), size);
  }
  return w;
}

const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const RULE = rgb(0.82, 0.82, 0.85);

function draw(pen: Pen, text: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; align?: 'left' | 'right' } = {}): void {
  const size = o.size ?? 10;
  const bold = o.bold ?? false;
  let cx = o.align === 'right' ? x - widthOf(pen.fonts, text, size, bold) : x;
  for (const run of scriptRuns(text)) {
    const f = pick(pen.fonts, run.ethiopic, bold);
    const t = printable(f, run.text);
    pen.page.drawText(t, { x: cx, y, size, font: f, color: o.color ?? INK });
    cx += f.widthOfTextAtSize(t, size);
  }
}

/** Greedy word wrap to `maxWidth`; a single word longer than the line is cut by characters. */
export function wrapText(fonts: Fonts, text: string, size: number, maxWidth: number, bold = false): string[] {
  const lines: string[] = [];
  let line = '';
  const push = (word: string) => {
    const probe = line ? `${line} ${word}` : word;
    if (widthOf(fonts, probe, size, bold) <= maxWidth) {
      line = probe;
      return;
    }
    if (line) lines.push(line);
    line = '';
    if (widthOf(fonts, word, size, bold) <= maxWidth) {
      line = word;
      return;
    }
    for (const ch of word) {
      if (widthOf(fonts, line + ch, size, bold) > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else line += ch;
    }
  };
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) if (word) push(word);
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

// ---------------------------------------------------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------------------------------------------------

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;

/** The line's words in the invoice's language: the product, then the listing it is for. */
export function lineDescription(line: InvoiceView['lines'][number], locale: InvoiceLocale): string {
  const name = locale === 'am' ? line.name_am || line.name_en : line.name_en;
  return line.listing_title ? `${name} — ${line.listing_title}` : name;
}

export async function renderInvoicePdf(invoice: InvoiceView, locale: InvoiceLocale): Promise<Uint8Array> {
  const L = INVOICE_LABELS[locale];
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${invoice.number}`);
  doc.setProducer('Gezalink');
  doc.setCreator('Gezalink');
  doc.setCreationDate(new Date(invoice.issued_at));
  doc.setModificationDate(new Date(invoice.issued_at));
  const fonts: Fonts = {
    latin: await doc.embedFont(fontFile('NotoSans-Regular.ttf'), { subset: true }),
    latinBold: await doc.embedFont(fontFile('NotoSans-Bold.ttf'), { subset: true }),
    ethiopic: await doc.embedFont(fontFile('NotoSansEthiopic-Regular.ttf'), { subset: true }),
    ethiopicBold: await doc.embedFont(fontFile('NotoSansEthiopic-Bold.ttf'), { subset: true }),
  };

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let pen: Pen = { fonts, page };
  const right = PAGE_W - MARGIN;
  let y = PAGE_H - MARGIN;

  // seller (left) and the title block (right)
  draw(pen, invoice.seller.legal_name, MARGIN, y - 4, { size: 16, bold: true });
  draw(pen, L.invoice, right, y - 4, { size: 20, bold: true, align: 'right' });
  y -= 24;
  const sellerLines = [invoice.seller.address, invoice.seller.email, invoice.seller.phone, invoice.seller.tin ? `${L.tin}: ${invoice.seller.tin}` : null].filter(
    (v): v is string => !!v,
  );
  for (const l of sellerLines) {
    for (const w of wrapText(fonts, l, 9, 260)) {
      draw(pen, w, MARGIN, y, { size: 9, color: MUTED });
      y -= 12;
    }
  }
  // the numbers block
  let ry = PAGE_H - MARGIN - 28;
  for (const [k, v] of [
    [L.number, invoice.number],
    [L.date, addisDate(invoice.issued_at)],
    [L.order, invoice.reference ?? ''],
  ] as const) {
    draw(pen, k, right - 130, ry, { size: 9, color: MUTED, align: 'right' });
    draw(pen, v, right, ry, { size: 10, bold: true, align: 'right' });
    ry -= 14;
  }
  y = Math.min(y, ry) - 22;

  // billed to
  draw(pen, L.billedTo.toUpperCase(), MARGIN, y, { size: 8, bold: true, color: MUTED });
  y -= 14;
  draw(pen, invoice.buyer_name, MARGIN, y, { size: 11, bold: true });
  y -= 14;
  for (const l of [invoice.buyer_tin ? `${L.tin}: ${invoice.buyer_tin}` : null, invoice.buyer_address].filter((v): v is string => !!v)) {
    for (const w of wrapText(fonts, l, 9, 300)) {
      draw(pen, w, MARGIN, y, { size: 9, color: MUTED });
      y -= 12;
    }
  }
  y -= 18;

  // the table
  const colQty = right - 190;
  const colUnit = right - 90;
  const descW = colQty - MARGIN - 28;
  const head = () => {
    pen.page.drawLine({ start: { x: MARGIN, y: y + 12 }, end: { x: right, y: y + 12 }, thickness: 0.8, color: INK });
    draw(pen, L.description, MARGIN, y, { size: 9, bold: true });
    draw(pen, L.quantity, colQty, y, { size: 9, bold: true, align: 'right' });
    draw(pen, L.unitPrice, colUnit, y, { size: 9, bold: true, align: 'right' });
    draw(pen, L.amount, right, y, { size: 9, bold: true, align: 'right' });
    y -= 8;
    pen.page.drawLine({ start: { x: MARGIN, y }, end: { x: right, y }, thickness: 0.4, color: RULE });
    y -= 16;
  };
  head();
  for (const line of invoice.lines) {
    const wrapped = wrapText(fonts, lineDescription(line, locale), 10, descW);
    if (y - wrapped.length * 13 < MARGIN + 150) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      pen = { fonts, page };
      y = PAGE_H - MARGIN - 12;
      head();
    }
    wrapped.forEach((w, i) => draw(pen, w, MARGIN, y - i * 13, { size: 10 }));
    draw(pen, String(line.quantity), colQty, y, { size: 10, align: 'right' });
    draw(pen, formatMoney(line.unit_amount), colUnit, y, { size: 10, align: 'right' });
    draw(pen, formatMoney(line.line_total), right, y, { size: 10, align: 'right' });
    y -= wrapped.length * 13 + 9;
    pen.page.drawLine({ start: { x: MARGIN, y: y + 12 }, end: { x: right, y: y + 12 }, thickness: 0.3, color: RULE });
  }

  // the totals
  if (y < MARGIN + 130) {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pen = { fonts, page };
    y = PAGE_H - MARGIN - 12;
  }
  y -= 12;
  const labelX = right - 120;
  const row = (label: string, value: string, bold = false) => {
    draw(pen, label, labelX, y, { size: bold ? 11 : 10, bold, align: 'right' });
    draw(pen, `${value} ${invoice.currency}`, right, y, { size: bold ? 11 : 10, bold, align: 'right' });
    y -= 16;
  };
  row(L.subtotal, formatMoney(invoice.subtotal));
  row(L.vat(formatRatePercent(invoice.vat_rate)), formatMoney(invoice.vat_amount));
  pen.page.drawLine({ start: { x: labelX - 150, y: y + 12 }, end: { x: right, y: y + 12 }, thickness: 0.6, color: INK });
  y -= 2;
  row(L.total, formatMoney(invoice.total), true);

  y -= 12;
  draw(pen, L.vatNote, MARGIN, y, { size: 8.5, color: MUTED });
  y -= 13;
  draw(pen, L.paid, MARGIN, y, { size: 8.5, color: MUTED });
  // no object streams: every viewer, accounting import and the tests can read the plain objects (the font names among them)
  return doc.save({ useObjectStreams: false });
}
