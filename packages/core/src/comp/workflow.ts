import type { Matter } from './jurisdictions';

/**
 * The walk: a road is an ordered list of boxes. Keeper's boxes carry law, sources and branches; these carry only the
 * shape each kind of box has (an answer, a paper, a letter, a signature, a call to a person).
 */
export type BoxKind = 'answer' | 'paper' | 'letter' | 'sign' | 'contact';
export interface Box {
  id: string;
  phase: string;
  title: string;
  kind: BoxKind;
  help: string;
}

const box = (id: string, phase: string, kind: BoxKind, title: string, help: string): Box => ({
  id,
  phase,
  kind,
  title,
  help,
});

const COMP: Box[] = [
  box('what_happened', 'P0', 'answer', 'What happened', 'In your own words: where, when and how.'),
  box('tell_employer', 'P1', 'letter', 'Tell your employer', 'A written notice, kept in your record.'),
  box('first_doctor', 'P2', 'contact', 'See a doctor', 'Find a provider and record the visit.'),
  box('work_status', 'P2', 'paper', 'Work status note', 'Photograph or upload the note.'),
  box('file_claim', 'P3', 'sign', 'File the claim', 'Review, sign and file your application.'),
  box('wage_proof', 'P4', 'paper', 'Wage proof', 'Pay stubs, or connect payroll.'),
  box('records_request', 'P5', 'letter', 'Ask for your records', 'A records request to the provider.'),
  box('decision', 'P6a', 'paper', 'The decision', 'Upload the letter you got.'),
  box('back_to_work', 'P7', 'answer', 'Back to work', 'How you are now.'),
];
const SHORT = (letter: string, paper: string): Box[] => [
  box('what_happened', 'P0', 'answer', 'What happened', 'In your own words.'),
  box('paper', 'P1', 'paper', paper, 'Photograph or upload it.'),
  box('letter', 'P2', 'letter', letter, 'Drafted from your record. You approve it before it goes.'),
  box('sign', 'P3', 'sign', 'Sign', 'Your signature, confirmed with the password.'),
  box('outcome', 'P4', 'answer', 'What came back', 'What they told you.'),
];

export const ROADS: Record<Matter, Box[]> = {
  workers_comp: COMP,
  erisa_appeal: SHORT('Appeal letter', 'The denial letter'),
  grievance: SHORT('Grievance form', 'The write-up or contract page'),
  unemployment: SHORT('Appeal letter', 'The determination'),
  fmla: SHORT('Leave request', 'The certification'),
  safety: SHORT('Safety complaint', 'A photo of the hazard'),
  va_benefits: SHORT('Claim form', 'The rating decision'),
  other: SHORT('Letter', 'Your paper'),
};
