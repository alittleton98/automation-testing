import { MATTERS, type Jurisdiction, type Matter } from '../comp/jurisdictions';
import { ROADS } from '../comp/workflow';
import { deadlinesFor, type CaseDeadline } from '../deadline/clocks';
import type { Doc } from '../persistence/store';

export type CaseStatus = 'open' | 'awaiting_member' | 'awaiting_agency' | 'submitted' | 'closed';

export interface CaseEvent {
  at: string;
  kind: string;
  text: string;
}

export interface Case extends Doc {
  member_id: string;
  matter: Matter;
  title: string;
  jurisdiction: Jurisdiction;
  status: CaseStatus;
  incident_day: string;
  what_happened: string;
  events: CaseEvent[];
  deadlines: CaseDeadline[];
  boxes: Record<string, { done_at: string; answer: string | null }>;
  slots: Record<string, { value: string; state: 'read' | 'confirmed' | 'rejected'; doc_id: string }>;
  signatures: { at: string; name: string; document: string }[];
  created_at: string;
}

export function newCase(input: {
  id: string;
  member_id: string;
  matter: Matter;
  jurisdiction: Jurisdiction;
  incident_day: string;
  what_happened: string;
  now: string;
}): Case {
  const { now, ...rest } = input;
  return {
    ...rest,
    title: MATTERS[input.matter],
    status: 'open',
    events: [{ at: now, kind: 'opened', text: 'Case opened' }],
    deadlines: deadlinesFor(input.matter, input.incident_day),
    boxes: input.what_happened ? { what_happened: { done_at: now, answer: input.what_happened } } : {},
    slots: {},
    signatures: [],
    created_at: now,
  };
}

/** The record is append-only: events are added, never edited. */
export function addEvent(c: Doc, kind: string, text: string, now = new Date().toISOString()) {
  (c.events as CaseEvent[]).push({ at: now, kind, text });
}

export function markBox(c: Doc, boxId: string, answer: string | null, now = new Date().toISOString()) {
  const box = ROADS[c.matter as Matter].find((b) => b.id === boxId);
  if (!box) return false;
  c.boxes[boxId] = { done_at: now, answer };
  addEvent(c, 'box', `${box.title}: done`, now);
  return true;
}

/** The walk as the screen draws it: every box, which are done, and the one to do next. */
export function workflowOf(c: Doc) {
  const boxes = ROADS[c.matter as Matter].map((b) => ({
    ...b,
    done: Object.hasOwn(c.boxes, b.id),
    answer: (c.boxes[b.id]?.answer ?? null) as string | null,
  }));
  const done = boxes.filter((b) => b.done).length;
  return { case_id: c.id, boxes, next: boxes.find((b) => !b.done)?.id ?? null, done, total: boxes.length };
}
