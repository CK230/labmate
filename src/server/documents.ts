import mammoth from 'mammoth';
import { randomUUID } from 'node:crypto';
import type { Chunk } from './schema.js';

export type LocatedText = { locator: string; text: string };

export async function extractDocument(fileName: string, data: Buffer): Promise<LocatedText[]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.docx')) {
    const { value } = await mammoth.extractRawText({ buffer: data });
    return value.split(/\n\s*\n/).map((text, index) => ({ locator: `段落 ${index + 1}`, text: text.trim() })).filter(item => item.text);
  }
  if (lower.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true }).promise;
    const pages: LocatedText[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' ').trim();
      if (text) pages.push({ locator: `第 ${i} 页`, text });
    }
    await pdf.destroy();
    return pages;
  }
  throw new Error('仅支持可提取文本的 PDF 或 DOCX 文件');
}

export function makeChunks(manualId: string, sections: LocatedText[], size = 650, overlap = 80): Chunk[] {
  const chunks: Chunk[] = [];
  for (const section of sections) {
    for (let start = 0; start < section.text.length; start += size - overlap) {
      const content = section.text.slice(start, start + size).trim();
      if (content) chunks.push({ id: randomUUID(), manualId, locator: section.locator, content });
      if (start + size >= section.text.length) break;
    }
  }
  return chunks;
}
