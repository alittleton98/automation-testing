/** The states Keeper's comp road holds, and the federal road. Names only: no law is carried into the skeleton. */
export const COMP_STATES = ['IL', 'IN', 'MI', 'OH', 'PA', 'TX', 'CA', 'NY', 'FL'] as const;
export const JURISDICTIONS = [...COMP_STATES, 'US'] as const;
export type Jurisdiction = (typeof JURISDICTIONS)[number];

/** Fails closed: anything unknown is US, never some state. */
export const jurisdictionOf = (v: unknown): Jurisdiction =>
  (JURISDICTIONS as readonly unknown[]).includes(v) ? (v as Jurisdiction) : 'US';

export const MATTERS = {
  workers_comp: "Workers' compensation",
  erisa_appeal: 'Benefit denial (ERISA)',
  grievance: 'Grievance or contract deadline',
  unemployment: 'Unemployment insurance',
  fmla: 'Family and medical leave',
  safety: 'Safety complaint',
  va_benefits: 'Veterans benefits',
  other: 'Something else',
} as const;
export type Matter = keyof typeof MATTERS;
export const matterOf = (v: unknown): Matter =>
  typeof v === 'string' && Object.hasOwn(MATTERS, v) ? (v as Matter) : 'other';
