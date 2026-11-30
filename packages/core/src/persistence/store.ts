/** Every record is a document with an id. Keeper's real tables have their own columns; the skeleton keeps the names only. */
export type Doc = { id: string; [key: string]: any };

/** The app database's tables (Keeper's DATABASE_URL). */
export const APP_TABLES = [
  'member_cases',
  'case_documents',
  'member_events',
  'mail_pieces',
  'locals',
  'union_roles',
  'case_access',
  'case_threads',
  'case_thread_messages',
  'firms',
  'firm_users',
  'firm_listings',
  'review_requests',
  'engagement_packets',
  'firm_case_notes',
  'firm_case_tasks',
  'lenders',
  'lender_users',
  'loan_applications',
  'loans',
  'member_connections',
  'member_keepsake',
  'text_threads',
  'text_thread_messages',
  'sent_reminders',
  'source_holds',
  'assistant_turns',
  'general_feedback',
  'union_clocks',
  'hardship_reviews',
  'notary_sessions',
  'audit_log',
  'sim_calls',
  'sim_controls',
] as const;
/** The identity database's tables (Keeper's AUTH_DATABASE_URL). */
export const IDENTITY_TABLES = ['profiles', 'sessions', 'subjects'] as const;

export type AppTable = (typeof APP_TABLES)[number];
export type IdentityTable = (typeof IDENTITY_TABLES)[number];

export interface Store<T extends string> {
  get(table: T, id: string): Promise<Doc | null>;
  /** Rows whose top-level fields equal `match`, oldest first. */
  list(table: T, match?: Record<string, unknown>): Promise<Doc[]>;
  put(table: T, doc: Doc): Promise<Doc>;
  /** Inserts only when the id is free. False when it was taken. */
  insert(table: T, doc: Doc): Promise<boolean>;
  /** Reads, changes and writes one row with nothing in between. Null when there is no such row. A throw writes nothing. */
  update(table: T, id: string, change: (doc: Doc) => void): Promise<Doc | null>;
  remove(table: T, id: string): Promise<boolean>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

const copy = <V>(v: V): V => structuredClone(v);

export class MemStore<T extends string> implements Store<T> {
  private tables = new Map<string, Map<string, Doc>>();

  constructor(private names: readonly T[]) {}

  private table(name: T) {
    if (!this.names.includes(name)) throw new Error(`unknown table ${name}`);
    let t = this.tables.get(name);
    if (!t) this.tables.set(name, (t = new Map()));
    return t;
  }
  async get(table: T, id: string) {
    return copy(this.table(table).get(id) ?? null);
  }
  async list(table: T, match: Record<string, unknown> = {}) {
    const want = Object.entries(match);
    return copy([...this.table(table).values()].filter((d) => want.every(([k, v]) => d[k] === v)));
  }
  async put(table: T, doc: Doc) {
    this.table(table).set(doc.id, copy(doc));
    return copy(doc);
  }
  async insert(table: T, doc: Doc) {
    if (this.table(table).has(doc.id)) return false;
    this.table(table).set(doc.id, copy(doc));
    return true;
  }
  async update(table: T, id: string, change: (doc: Doc) => void) {
    const doc = copy(this.table(table).get(id) ?? null);
    if (!doc) return null;
    change(doc);
    this.table(table).set(id, copy(doc));
    return doc;
  }
  async remove(table: T, id: string) {
    return this.table(table).delete(id);
  }
  async ping() {
    return true;
  }
  async close() {}
}
