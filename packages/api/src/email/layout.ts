/** Branded, responsive HTML shell (table layout, inline styles) plus a plain-text twin. */
import { supportAddress } from './config';

export const BRAND = 'Gezalink';
const COLOR = '#0f766e';

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export type Content = {
  /** Inbox preview line. */
  preheader?: string;
  heading: string;
  /** Paragraphs, plain text (escaped here). */
  paragraphs: string[];
  /** Big code block (OTP). */
  code?: string;
  cta?: { label: string; url: string };
  /** Small grey text under the button. */
  footnote?: string;
};

export function render(c: Content): { html: string; text: string } {
  const support = supportAddress();
  const paras = c.paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#27272a">${esc(p)}</p>`).join('');
  const code = c.code
    ? `<p style="margin:18px 0;font-size:30px;font-weight:700;letter-spacing:.22em;font-family:ui-monospace,Menlo,monospace;color:#18181b">${esc(c.code)}</p>`
    : '';
  const cta = c.cta
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td style="background:${COLOR};border-radius:8px"><a href="${esc(c.cta.url)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${esc(c.cta.label)}</a></td></tr></table>` +
      `<p style="margin:0 0 14px;font-size:12px;color:#71717a;word-break:break-all">If the button does not work, copy this link: ${esc(c.cta.url)}</p>`
    : '';
  const foot = c.footnote ? `<p style="margin:14px 0 0;font-size:13px;line-height:1.5;color:#52525b">${esc(c.footnote)}</p>` : '';
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.heading)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif">` +
    (c.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(c.preheader)}</div>` : '') +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px">` +
    `<tr><td style="padding:20px 28px;border-bottom:3px solid ${COLOR};font-size:20px;font-weight:700;color:${COLOR}">${BRAND}</td></tr>` +
    `<tr><td style="padding:28px"><h1 style="margin:0 0 16px;font-size:20px;color:#18181b">${esc(c.heading)}</h1>${paras}${code}${cta}${foot}</td></tr>` +
    `<tr><td style="padding:16px 28px;border-top:1px solid #e4e4e7;font-size:12px;color:#71717a">${BRAND}, Ethiopia's property marketplace.` +
    (support ? ` Questions? Write to ${esc(support)}.` : '') + `</td></tr></table></td></tr></table></body></html>`;
  const text = [
    c.heading, '', ...c.paragraphs.flatMap((p) => [p, '']),
    ...(c.code ? [c.code, ''] : []),
    ...(c.cta ? [`${c.cta.label}: ${c.cta.url}`, ''] : []),
    ...(c.footnote ? [c.footnote, ''] : []),
    `-- ${BRAND}`, ...(support ? [`Questions? ${support}`] : []),
  ].join('\n');
  return { html, text };
}
