import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import am from '../messages/am.json';
import { HELP_RELATED, HELP_TOPICS, isHelpTopic, type HelpSection } from './help';
import { LIMITS } from './listing-wizard';

const catalogs = { en, am } as const;

type Help = {
  topics: Record<string, { title: string; summary: string }>;
  pages: Record<string, { intro: string; sections: HelpSection[] }>;
  related: Record<string, string>;
};
const helpOf = (l: keyof typeof catalogs) => (catalogs[l] as unknown as { help: Help }).help;

describe('help centre content', () => {
  for (const locale of ['en', 'am'] as const) {
    describe(locale, () => {
      const help = helpOf(locale);

      it('has a title and a summary for every topic, and a page with sections for each', () => {
        for (const topic of HELP_TOPICS) {
          expect(help.topics[topic]?.title, `${topic} title`).toBeTruthy();
          expect(help.topics[topic]?.summary, `${topic} summary`).toBeTruthy();
          expect(help.pages[topic]?.intro, `${topic} intro`).toBeTruthy();
          expect(help.pages[topic]?.sections.length, `${topic} sections`).toBeGreaterThan(0);
          for (const s of help.pages[topic]!.sections) {
            expect(s.title.trim(), `${topic} section title`).not.toBe('');
            // a section is either prose or a list under a title; at least one of them has words
            expect(s.body.trim() !== '' || (s.items?.length ?? 0) > 0, `${topic}: ${s.title}`).toBe(true);
            for (const item of s.items ?? []) expect(item.trim()).not.toBe('');
          }
        }
      });

      it('has a label for every related link', () => {
        for (const topic of HELP_TOPICS) {
          for (const link of HELP_RELATED[topic]) {
            expect(help.related[link.labelKey], `${topic} -> ${link.href}`).toBeTruthy();
            expect(link.href.startsWith('/')).toBe(true);
          }
        }
      });

      it('carries no exclamation mark and no emoji (the copy rules of notifications apply to help too)', () => {
        const all = JSON.stringify(help);
        expect(all).not.toMatch(/!/);
        expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
      });
    });
  }

  it('gives both languages the same topics, sections and list lengths', () => {
    for (const topic of HELP_TOPICS) {
      const a = helpOf('en').pages[topic]!.sections;
      const b = helpOf('am').pages[topic]!.sections;
      expect(b.length, topic).toBe(a.length);
      a.forEach((s, i) => expect(b[i]!.items?.length ?? 0, `${topic} #${i}`).toBe(s.items?.length ?? 0));
    }
  });

  it('only links to pages that exist as help topics', () => {
    for (const topic of HELP_TOPICS) {
      for (const link of HELP_RELATED[topic]) {
        if (link.href.startsWith('/help/')) expect(isHelpTopic(link.href.slice('/help/'.length))).toBe(true);
      }
    }
    expect(isHelpTopic('nope')).toBe(false);
  });
});

/**
 * The help words quote numbers the product enforces. A number that moves in the code moves here too, or this fails: help that
 * promises "three photos" while the wizard asks for four is worse than no help. The wizard's limits are pinned here; the ones the
 * services own (listing lengths, material edits, credits, retention) are pinned in `packages/api/src/__tests__/help-claims.test.ts`.
 */
describe('help claims match the product', () => {
  const posting = JSON.stringify(helpOf('en').pages.posting);
  const payments = JSON.stringify(helpOf('en').pages.payments);

  it('the photo and description minimums are the wizard limits', () => {
    expect(LIMITS.minPhotos).toBe(3);
    expect(posting).toContain('at least three photos');
    expect(LIMITS.minDescription).toBe(80);
    expect(posting).toContain(`at least ${LIMITS.minDescription} characters`);
  });

  it('the invoice number looks like the one the database issues (GZ-INV-YYYY-NNNNNN)', () => {
    const shown = /GZ-INV-(\d{4})-(\d{6})/.exec(payments);
    expect(shown).not.toBeNull();
  });
});
