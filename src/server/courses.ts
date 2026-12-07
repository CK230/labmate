import { createHash } from 'node:crypto';
import { courseCatalog } from './course-catalog.js';
import { all, get, id, now, run, transaction } from './db.js';
import { extractDocument, makeChunks, type LocatedText } from './documents.js';
import { cosine, EMBEDDING_VERSION, embed, readVector, vectorBuffer } from './embedding.js';
import { HttpError } from './errors.js';

export type CourseReference = {
  courseId: string;
  courseName: string;
  cardId: string;
  title: string;
  content: string;
  source?: string;
};

export type CourseImportTarget = { courseId: string } | { name: string };
type CourseRow = { id: string; name: string; built_in: number; documentCount: number };
type BuiltInCourse = (typeof courseCatalog)[number];
type BuiltInVectorRow = { card_id: string; embedding: Uint8Array };
type ImportedVectorRow = BuiltInVectorRow & { locator: string; content: string; source: string };

const builtInCourses = new Map<string, BuiltInCourse>(courseCatalog.map(course => [course.id, course]));
const builtInVersions = new Map(courseCatalog.map(course => [
  course.id,
  createHash('sha256').update(EMBEDDING_VERSION).update(JSON.stringify(course.cards)).digest('hex'),
]));
const indexes = new WeakMap<typeof embed, Map<string, Promise<IndexedCard[]>>>();
const courseSummary = `SELECT c.id, c.name, c.built_in,
  (SELECT COUNT(*) FROM course_documents d WHERE d.course_id = c.id) AS documentCount
  FROM courses c`;

transaction(() => {
  for (const course of courseCatalog) {
    run('INSERT INTO courses (id, name, built_in) VALUES (?, ?, 1) ON CONFLICT(id) DO UPDATE SET name = excluded.name',
      course.id, course.name);
  }
});

function summarizeCourse(row: CourseRow) {
  return { id: row.id, name: row.name, builtIn: Boolean(row.built_in), documentCount: row.documentCount };
}

export function listCourses() {
  return all<CourseRow>(`${courseSummary} ORDER BY c.built_in DESC, c.rowid`).map(summarizeCourse);
}

export function validateCourseIds(courseIds: readonly string[]) {
  const selected = [...new Set(courseIds)];
  for (const courseId of selected) {
    if (!get('SELECT 1 FROM courses WHERE id = ?', courseId)) throw new HttpError(400, '部分所选课程不存在，请刷新课程列表');
  }
  return selected;
}

async function extractCourseText(fileName: string, data: Buffer): Promise<LocatedText[]> {
  if (/\.(md|markdown)$/i.test(fileName)) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data).trim();
    } catch (error) {
      throw new HttpError(400, '请使用 UTF-8 编码的 Markdown 文件', { cause: error });
    }
    if (text.includes('\0')) throw new HttpError(400, 'Markdown 文件必须包含可读取的文本');
    const sections = text.split(/\r?\n(?=#{1,6}\s)/u);
    return sections.map((section, index) => ({ text: section.trim(), locator: `第 ${index + 1} 节` }));
  }
  if (!/\.(pdf|docx)$/i.test(fileName)) throw new HttpError(400, '仅支持 PDF、DOCX 或 Markdown 课程资料');
  return extractDocument(fileName, data);
}

async function embedCourseText(text: string, embedder: typeof embed): Promise<Float32Array> {
  const vector = await embedder(text);
  if (!vector.length || !vector.every(Number.isFinite)) throw new Error('向量模型返回了无效数据');
  return vector;
}

export async function importCourseMaterial(target: CourseImportTarget, fileName: string, data: Buffer, embedder: typeof embed) {
  const courseId = 'courseId' in target ? target.courseId : id();
  if ('courseId' in target && !get('SELECT 1 FROM courses WHERE id = ?', courseId)) {
    throw new HttpError(404, '课程不存在，请刷新课程列表');
  }
  if ('name' in target && get('SELECT 1 FROM courses WHERE name = ?', target.name)) {
    throw new HttpError(409, '已有同名课程，请选择为已有课程添加资料');
  }

  const sections = (await extractCourseText(fileName, data)).filter(section => /[\p{L}\p{N}]/u.test(section.text));
  if (!sections.length) throw new HttpError(400, '课程资料没有可提取的文字');
  const documentId = id();
  const chunks: { id: string; locator: string; content: string; embedding: Buffer }[] = [];
  try {
    for (const chunk of makeChunks(documentId, sections, 360, 40)) {
      const embedding = vectorBuffer(await embedCourseText(chunk.content, embedder));
      if (chunks.length && chunks[0].embedding.byteLength !== embedding.byteLength) throw new Error('向量维度不一致');
      chunks.push({ ...chunk, embedding });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '本地向量模型不可用，请重试';
    throw new HttpError(503, message, { cause: error });
  }

  return transaction(() => {
    if ('name' in target) {
      if (get('SELECT 1 FROM courses WHERE name = ?', target.name)) {
        throw new HttpError(409, '已有同名课程，请选择为已有课程添加资料');
      }
      run('INSERT INTO courses (id, name, built_in) VALUES (?, ?, 0)', courseId, target.name);
    }
    run('INSERT INTO course_documents (id, course_id, name, created_at) VALUES (?, ?, ?, ?)', documentId, courseId, fileName, now());
    for (const chunk of chunks) {
      run('INSERT INTO course_chunks (id, document_id, locator, content, embedding) VALUES (?, ?, ?, ?, ?)',
        chunk.id, documentId, chunk.locator, chunk.content, chunk.embedding);
    }
    const course = summarizeCourse(get<CourseRow>(`${courseSummary} WHERE c.id = ?`, courseId)!);
    return { course, document: { id: documentId, name: fileName, chunks: chunks.length } };
  });
}

type IndexedCard = { reference: CourseReference; embedding: Uint8Array };

async function buildBuiltInIndex(course: BuiltInCourse, embedder: typeof embed): Promise<IndexedCard[]> {
  const reference = (card: BuiltInCourse['cards'][number]): CourseReference => ({
    courseId: course.id, courseName: course.name, cardId: card.id, title: card.title, content: card.content,
  });
  const persist = embedder === embed;
  const version = builtInVersions.get(course.id)!;
  if (persist) {
    const stored = all<BuiltInVectorRow>(
      'SELECT card_id, embedding FROM course_builtin_vectors WHERE course_id = ? AND version = ?', course.id, version);
    const vectors = new Map(stored.map(row => [row.card_id, row.embedding]));
    if (course.cards.every(card => vectors.has(card.id))) {
      return course.cards.map(card => ({ reference: reference(card), embedding: vectors.get(card.id)! }));
    }
  }
  const cards: IndexedCard[] = [];
  for (const card of course.cards) {
    const embedding = vectorBuffer(await embedCourseText(card.content, embedder));
    if (cards.length && cards[0].embedding.byteLength !== embedding.byteLength) throw new Error('向量维度不一致');
    cards.push({ reference: reference(card), embedding });
  }
  if (persist) {
    transaction(() => {
      run('DELETE FROM course_builtin_vectors WHERE course_id = ?', course.id);
      for (const { reference, embedding } of cards) {
        run('INSERT INTO course_builtin_vectors (course_id, card_id, version, embedding) VALUES (?, ?, ?, ?)',
          course.id, reference.cardId, version, embedding);
      }
    });
  }
  return cards;
}

function getBuiltInIndex(course: BuiltInCourse, embedder: typeof embed) {
  let indexesByCourse = indexes.get(embedder);
  if (!indexesByCourse) {
    indexesByCourse = new Map();
    indexes.set(embedder, indexesByCourse);
  }
  const pending = indexesByCourse.get(course.id);
  if (pending) return pending;
  const index = buildBuiltInIndex(course, embedder).catch(error => {
    indexesByCourse.delete(course.id);
    throw error;
  });
  indexesByCourse.set(course.id, index);
  return index;
}

function importedCards(courseId: string, courseName: string): IndexedCard[] {
  return all<ImportedVectorRow>(`SELECT ch.id AS card_id, ch.locator, ch.content, ch.embedding, d.name AS source
    FROM course_documents d JOIN course_chunks ch ON ch.document_id = d.id
    WHERE d.course_id = ? ORDER BY d.rowid, ch.rowid`, courseId).map(row => ({
    reference: { courseId, courseName, cardId: row.card_id, title: row.locator, content: row.content, source: row.source },
    embedding: row.embedding,
  }));
}

export async function findCourseEvidence(courseIds: readonly string[], vector: Float32Array, embedder: typeof embed): Promise<CourseReference[]> {
  const ranked: { reference: CourseReference; score: number }[] = [];
  const rank = (cards: IndexedCard[]) => {
    for (const { reference, embedding } of cards) {
      if (embedding.byteLength !== vector.byteLength) continue;
      const score = cosine(vector, readVector(embedding));
      if (score >= 0.5) ranked.push({ reference, score });
    }
  };

  for (const courseId of new Set(courseIds)) {
    const course = get<{ name: string }>('SELECT name FROM courses WHERE id = ?', courseId);
    if (!course) continue;
    try {
      rank(importedCards(courseId, course.name));
    } catch {
      // An unavailable optional index must not interrupt handbook retrieval.
    }
    const builtIn = builtInCourses.get(courseId);
    if (builtIn) {
      try {
        rank(await getBuiltInIndex(builtIn, embedder));
      } catch {
        // Imported materials are independent of the built-in index.
      }
    }
  }
  return ranked.sort((left, right) => right.score - left.score).slice(0, 3).map(item => item.reference);
}
