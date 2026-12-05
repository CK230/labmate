import { join } from 'node:path';
import { config } from './config.js';
import type { Chunk } from './schema.js';

let extractor: Promise<any> | undefined;

async function getExtractor() {
  if (!extractor) extractor = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = join(config.dataDir, 'models');
    env.remoteHost = config.modelHost;
    env.remotePathTemplate = '{model}/resolve/master/';
    return pipeline('feature-extraction', 'Xenova/bge-small-zh-v1.5', { dtype: 'q8' });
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

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error('向量维度不一致');
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return dot / (Math.sqrt(aa) * Math.sqrt(bb) || 1);
}

export function rankChunks(query: Float32Array, chunks: Chunk[], limit = 5): Chunk[] {
  return chunks.map(chunk => {
    const bytes = Uint8Array.from(chunk.embedding!);
    return { chunk, score: cosine(query, new Float32Array(bytes.buffer)) };
  }).sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.chunk);
}
