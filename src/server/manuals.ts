import { randomUUID } from 'node:crypto';
import { transaction } from './db.js';
import { extractDocument, makeChunks } from './documents.js';
import { embed, rankChunks, vectorBuffer } from './embedding.js';
import { HttpError } from './errors.js';
import * as store from './manual-store.js';

export function requireManual(manualId: string) {
  if (!store.manualExists(manualId)) throw new HttpError(404, '手册不存在');
}

export function deleteManual(manualId: string) {
  return transaction(() => {
    requireManual(manualId);
    if (!store.deleteUnusedManual(manualId)) throw new HttpError(409, '该手册仍被实验使用，请先删除关联实验');
    return { ok: true };
  });
}

async function embedText(text: string, embedder: typeof embed) {
  try {
    return await embedder(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : '本地向量模型不可用，请重试';
    throw new HttpError(503, message, { cause: error });
  }
}

export async function importManual(fileName: string, data: Buffer, embedder: typeof embed) {
  const sections = await extractDocument(fileName, data);
  if (sections.reduce((sum, section) => sum + section.text.length, 0) < 40) {
    throw new HttpError(400, '手册文字不足，扫描版 PDF 暂不支持');
  }
  const manualId = randomUUID();
  const chunks = [];
  for (const chunk of makeChunks(manualId, sections)) {
    chunks.push({ ...chunk, embedding: vectorBuffer(await embedText(chunk.content, embedder)) });
  }
  const mime = fileName.toLowerCase().endsWith('.pdf')
    ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  store.insertManual(manualId, fileName, mime, chunks);
  return { id: manualId, name: fileName, sections: sections.length, chunks: chunks.length };
}

export async function findManualEvidence(manualId: string, query: string, embedder: typeof embed) {
  const chunks = store.manualChunks(manualId);
  const vector = await embedText(query, embedder);
  return { vector, evidence: rankChunks(vector, chunks, 5).map(chunk => chunk.content) };
}
