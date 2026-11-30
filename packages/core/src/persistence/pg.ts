import pg from 'pg';
import { MemStore, type Doc, type Store } from './store';

export class PgStore<T extends string> implements Store<T> {
  private pool: pg.Pool;

  constructor(
    url: string,
    private names: readonly T[],
  ) {
    this.pool = new pg.Pool({ connectionString: url, max: 10 });
    // A dropped idle connection must not crash the process; the next query reconnects.
    this.pool.on('error', (err) => console.error('[pg]', err.message));
  }

  /** Creates what is missing. Never drops anything. */
  async ensureSchema() {
    await this.transaction(async (client) => {
      // Two processes starting together wait for each other here.
      await client.query('SELECT pg_advisory_xact_lock(715272020)');
      for (const t of this.names) {
        await client.query(
          `CREATE TABLE IF NOT EXISTS ${t} (
             id text PRIMARY KEY, seq bigint GENERATED ALWAYS AS IDENTITY, data jsonb NOT NULL,
             created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
        );
        await client.query(`CREATE INDEX IF NOT EXISTS idx_${t}_data ON ${t} USING gin (data jsonb_path_ops)`);
      }
    });
  }
  private async transaction<R>(work: (client: pg.PoolClient) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const r = await work(client);
      await client.query('COMMIT');
      return r;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  private name(t: T): string {
    if (!this.names.includes(t)) throw new Error(`unknown table ${t}`);
    return t;
  }
  async get(table: T, id: string) {
    const r = await this.pool.query(`SELECT data FROM ${this.name(table)} WHERE id = $1`, [id]);
    return (r.rows[0]?.data as Doc) ?? null;
  }
  async list(table: T, match: Record<string, unknown> = {}) {
    const r = await this.pool.query(`SELECT data FROM ${this.name(table)} WHERE data @> $1 ORDER BY seq`, [
      JSON.stringify(match),
    ]);
    return r.rows.map((x) => x.data as Doc);
  }
  async put(table: T, doc: Doc) {
    await this.pool.query(
      `INSERT INTO ${this.name(table)} (id, data) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [doc.id, JSON.stringify(doc)],
    );
    return doc;
  }
  async insert(table: T, doc: Doc) {
    const r = await this.pool.query(
      `INSERT INTO ${this.name(table)} (id, data) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
      [doc.id, JSON.stringify(doc)],
    );
    return r.rowCount === 1;
  }
  async update(table: T, id: string, change: (doc: Doc) => void) {
    const name = this.name(table);
    return this.transaction(async (client) => {
      const r = await client.query(`SELECT data FROM ${name} WHERE id = $1 FOR UPDATE`, [id]);
      const doc = (r.rows[0]?.data as Doc) ?? null;
      if (doc) {
        change(doc);
        await client.query(`UPDATE ${name} SET data = $2, updated_at = now() WHERE id = $1`, [id, JSON.stringify(doc)]);
      }
      return doc;
    });
  }
  async remove(table: T, id: string) {
    const r = await this.pool.query(`DELETE FROM ${this.name(table)} WHERE id = $1`, [id]);
    return (r.rowCount ?? 0) > 0;
  }
  async ping() {
    return this.pool.query('SELECT 1').then(
      () => true,
      () => false,
    );
  }
  async close() {
    await this.pool.end();
  }
}

/** Postgres when a url is given, memory when none is. */
export async function openStore<T extends string>(url: string | undefined, names: readonly T[]): Promise<Store<T>> {
  if (!url) return new MemStore(names);
  const s = new PgStore(url, names);
  await s.ensureSchema();
  return s;
}
