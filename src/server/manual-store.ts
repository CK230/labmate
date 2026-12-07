import { all, get, now, run, transaction } from './db.js';
import type { Chunk } from './schema.js';

export function listManuals() {
  return all(`SELECT m.id, m.name, m.created_at,
    (SELECT COUNT(*) FROM experiments e WHERE e.manual_id = m.id) AS experimentCount
    FROM manuals m ORDER BY m.created_at DESC`);
}

export function manualExists(manualId: string) {
  return Boolean(get('SELECT id FROM manuals WHERE id = ?', manualId));
}

export function deleteUnusedManual(manualId: string) {
  return Boolean(run(`DELETE FROM manuals WHERE id = ?
    AND NOT EXISTS (SELECT 1 FROM experiments WHERE manual_id = manuals.id)`, manualId).changes);
}

export function insertManual(manualId: string, name: string, mime: string, chunks: (Chunk & { embedding: Buffer })[]) {
  transaction(() => {
    run('INSERT INTO manuals(id, name, mime, created_at) VALUES (?, ?, ?, ?)', manualId, name, mime, now());
    for (const chunk of chunks) {
      run('INSERT INTO chunks(id, manual_id, locator, content, embedding) VALUES (?, ?, ?, ?, ?)',
        chunk.id, manualId, chunk.locator, chunk.content, chunk.embedding);
    }
  });
}

export function manualText(manualId: string) {
  return all<{ content: string }>('SELECT content FROM chunks WHERE manual_id = ? ORDER BY rowid', manualId)
    .map(row => row.content).join('\n\n');
}

export function manualChunks(manualId: string): Chunk[] {
  type ChunkRow = { id: string; locator: string; content: string; embedding: Uint8Array };
  return all<ChunkRow>('SELECT id, locator, content, embedding FROM chunks WHERE manual_id = ? ORDER BY rowid', manualId)
    .map(row => ({ ...row, manualId, embedding: Buffer.from(row.embedding) }));
}
