import { MATTERS, type Matter } from '../comp/jurisdictions';
import type { Doc } from '../persistence/store';

/** Placeholder letters. Keeper's carry law and citations; these carry the member's facts and a mark saying so. */
export function draftLetter(kind: string, c: Doc, name: string, to: string): string {
  return [
    'SIMULATED LETTER: NOT FOR USE',
    '',
    `To: ${to}`,
    `Re: ${MATTERS[c.matter as Matter]} (${c.jurisdiction}), ${c.incident_day}`,
    '',
    `This is a placeholder ${kind.replace(/[_-]/g, ' ')} letter.`,
    '',
    c.what_happened || '(Nothing has been written about what happened.)',
    '',
    'Signed,',
    name,
  ].join('\n');
}

export const MAIL_PRICES_CENTS = { certified: 899, first_class: 149, fax: 99 } as const;
export type MailChannel = keyof typeof MAIL_PRICES_CENTS;
export const isMailChannel = (v: unknown): v is MailChannel =>
  typeof v === 'string' && Object.hasOwn(MAIL_PRICES_CENTS, v);
