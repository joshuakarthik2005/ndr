// Conversations and opt-outs. Kept in memory, saved to Postgres if DATABASE_URL is set, else to a file.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { log } from './pii.js';

export class Store {
  constructor({ databaseUrl = '', file = null } = {}) {
    this.databaseUrl = databaseUrl;
    this.file = file;
    this.conversations = new Map();
    this.optOuts = new Set(); // hashes of phone numbers
  }

  async init() {
    let saved = [];
    if (this.databaseUrl) {
      const { default: pg } = await import('pg');
      this.db = new pg.Pool({ connectionString: this.databaseUrl });
      // Hosted Postgres drops idle connections; without a listener that would crash the process.
      this.db.on('error', (error) => log('db.connection_lost', { reason: error.message }));
      await this.db.query('CREATE TABLE IF NOT EXISTS docs (id text PRIMARY KEY, body jsonb NOT NULL)');
      saved = (await this.db.query('SELECT id, body FROM docs')).rows;
    } else if (this.file) {
      saved = JSON.parse(await readFile(this.file, 'utf8').catch(() => '[]'));
    }
    for (const { id, body } of saved) {
      if (id.startsWith('optout:')) this.optOuts.add(id.slice(7));
      else this.conversations.set(id, body);
    }
    return this;
  }

  // File writes are queued so two requests cannot interleave and corrupt the file.
  put(id, body) {
    if (this.db) return this.write(id, body);
    this.queue = (this.queue || Promise.resolve()).then(() => this.write(id, body));
    return this.queue;
  }

  async write(id, body) {
    if (this.db) {
      await this.db.query(
        'INSERT INTO docs (id, body) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET body = $2',
        [id, JSON.stringify(body)],
      );
    } else if (this.file) {
      const all = [
        ...[...this.conversations].map(([key, value]) => ({ id: key, body: value })),
        ...[...this.optOuts].map((hash) => ({ id: `optout:${hash}`, body: {} })),
      ];
      await mkdir(new URL('.', this.file), { recursive: true });
      // Write a copy then rename, so a crash cannot leave a half-written file.
      const draft = new URL(`${this.file.href}.tmp`);
      await writeFile(draft, JSON.stringify(all));
      await rename(draft, this.file);
    }
  }

  async save(conversation) {
    this.conversations.set(conversation.id, conversation);
    await this.put(conversation.id, conversation);
  }

  async addOptOut(hash) {
    this.optOuts.add(hash);
    await this.put(`optout:${hash}`, {});
  }

  // Only used to reset the sandbox's test customer (see server.js).
  async removeOptOut(hash) {
    this.optOuts.delete(hash);
    if (this.db) await this.db.query('DELETE FROM docs WHERE id = $1', [`optout:${hash}`]);
    else await this.put(`optout:${hash}`, {});
  }

  get(id) {
    return this.conversations.get(id);
  }

  all() {
    return [...this.conversations.values()];
  }
}
