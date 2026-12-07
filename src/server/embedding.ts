import { join } from 'node:path';
import { config } from './config.js';
import type { Chunk } from './schema.js';

const MODEL_NAME = 'Xenova/bge-small-zh-v1.5';
const MODEL_DTYPE = 'q8';
export const EMBEDDING_VERSION = `${MODEL_NAME}:${MODEL_DTYPE}:cls-normalized`;

let extractor: Promise<any> | undefined;

async function getExtractor() {
  if (!extractor) extractor = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = join(config.dataDir, 'models');
    env.remoteHost = config.modelHost;
    env.remotePathTemplate = '{model}/resolve/master/';
    return pipeline('feature-extraction', MODEL_NAME, { dtype: MODEL_DTYPE });
  })();
  try { return await extractor; }
  catch (error) { extractor = undefined; throw new Error(`本地向量模型加载失败：${String(error)}`); }
}

export async function embed(text: string, isQuery = false): Promise<Float32Array> {
  const model = await getExtractor();
  const input = isQuery ? `为这个句子生成表示以用于检索相关文章：${text}` : text;
  const output = await model(input, { pooling: 'cls', normalize: true });
  return Float32Array.from(output.data as Iterable<number>);
}

export function vectorBuffer(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function readVector(bytes: Uint8Array): Float32Array {
  return new Float32Array(Uint8Array.from(bytes).buffer);
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error('向量维度不一致');
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return dot / (Math.sqrt(aa) * Math.sqrt(bb) || 1);
}

export function rankChunks(query: Float32Array, chunks: Chunk[], limit = 5): Chunk[] {
  return chunks.map(chunk => ({ chunk, score: cosine(query, readVector(chunk.embedding!)) }))
    .sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.chunk);
}
