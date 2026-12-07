import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

const dataDir = mkdtempSync(join(tmpdir(), 'labmate-course-import-'));
process.env.LABMATE_DATA_DIR = dataDir;
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');
const { vectorBuffer } = await import('../src/server/embedding.ts');
const { findCourseEvidence } = await import('../src/server/courses.ts');

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function upload(app: FastifyInstance, filename: string, data: Buffer | string, fields: Record<string, string>, fileFirst = false) {
  const boundary = 'labmate-course-import';
  const file = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    Buffer.from(data), Buffer.from('\r\n'),
  ]);
  const metadata = Object.entries(fields).map(([key, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
  return app.inject({
    method: 'POST', url: '/api/courses/import', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([...(fileFirst ? [file, ...metadata] : [...metadata, file]), Buffer.from(`--${boundary}--\r\n`)]),
  });
}

const plan = { goal: '处理文件', steps: [{ title: '读写文件', instruction: '从输入文件读取内容', check: '输出正确' }] };
const firstVector = new Float32Array([1, 0]);
const secondVector = new Float32Array([0, 1]);

test('Markdown 创建课程，PDF 和 DOCX 追加资料，已关联实验实时读取', async t => {
  const question = '文件处理实验要做什么？';
  const embedder = async (text: string) => text.includes('语法树') ? secondVector : firstVector;
  const calls: string[] = [];
  const app = await createApp({ embedder, caller: async ({ task, user }) => {
    calls.push(user);
    return task === 'generatePlan' ? plan : { answer: '按实验手册处理文件。' };
  } });
  t.after(() => app.close());

  const catalog = (await app.inject({ method: 'GET', url: '/api/courses' })).json();
  assert.equal(catalog.length, 8);
  assert.ok(catalog.every((item: { builtIn: boolean; documentCount: number }) => item.builtIn && item.documentCount === 0));

  const created = await upload(app, 'notes.markdown', '# 语法树\n\n语法树表示句法结构。', { name: ' 编译原理 ' }, true);
  assert.equal(created.statusCode, 200, created.body);
  const course = created.json().course;
  assert.deepEqual(course, { id: course.id, name: '编译原理', builtIn: false, documentCount: 1 });
  assert.equal(created.json().document.chunks, 1);

  db.prepare('INSERT INTO manuals VALUES (?, ?, ?, ?)').run('course-manual', 'manual.pdf', 'application/pdf', '2026-01-01');
  db.prepare('INSERT INTO chunks VALUES (?, ?, ?, ?, ?)').run('course-manual-chunk', 'course-manual', '第 1 页',
    '读取输入文件，统计行数并验证输出。', vectorBuffer(firstVector));
  const experiment = await app.inject({ method: 'POST', url: '/api/experiments', payload: {
    title: '文件读写', environment: 'Python', manualId: 'course-manual', courseIds: [course.id, course.id],
  } });
  assert.equal(experiment.statusCode, 200, experiment.body);
  assert.deepEqual(experiment.json().courses, [{ id: course.id, name: course.name }]);
  assert.equal('courseEvidence' in JSON.parse(calls.at(-1)!), false);
  const ask = () => app.inject({ method: 'POST', url: `/api/experiments/${experiment.json().id}/messages`, payload: { kind: 'question', question } });
  assert.equal('courseReferences' in (await ask()).json(), false);

  const pdf = await upload(app, 'reading.pdf', readFileSync(join(process.cwd(), 'tests/fixtures/manual.pdf')), { courseId: course.id });
  assert.equal(pdf.statusCode, 200, pdf.body);
  assert.equal(pdf.json().course.documentCount, 2);
  assert.equal(pdf.json().document.name, 'reading.pdf');
  const answer = await ask();
  assert.equal(answer.statusCode, 200, answer.body);
  assert.equal(answer.json().courseReferences[0].source, 'reading.pdf');
  assert.match(answer.json().courseReferences[0].content, /Python file handling lab/);
  assert.deepEqual(JSON.parse(calls.at(-1)!).evidence, ['读取输入文件，统计行数并验证输出。']);

  const docx = await upload(app, 'reading.docx', readFileSync(join(process.cwd(), 'tests/fixtures/manual.docx')), { courseId: 'operating-systems' });
  assert.equal(docx.statusCode, 200, docx.body);
  assert.deepEqual(docx.json().course, { id: 'operating-systems', name: '操作系统', builtIn: true, documentCount: 1 });
  const withUnavailableBuiltIn = await findCourseEvidence(['operating-systems'], firstVector, async () => { throw new Error('内置模型缓存暂时不可用'); });
  assert.ok(withUnavailableBuiltIn.some(item => item.source === 'reading.docx' && item.content.includes('统计行数')));
});

test('导入校验与向量化失败不会创建半份课程资料', async t => {
  let embeddings = 0;
  const app = await createApp({ embedder: async () => {
    if (++embeddings > 1) throw new Error('向量服务暂不可用');
    return firstVector;
  }, caller: async () => { assert.fail('无效课程应在调用模型前被拒绝'); } });
  t.after(() => app.close());

  const cases = [
    ['notes.txt', '合法文字', { name: '未知格式' }, 400],
    ['notes.md', '# \n\n---', { name: '没有文字' }, 400],
    ['notes.md', Buffer.from([0xff]), { name: '编码错误' }, 400],
    ['notes.md', '课程简介。', { name: '同时指定', courseId: 'operating-systems' }, 400],
    ['notes.md', '课程简介。', { courseId: 'unknown' }, 404],
    ['notes.md', '课程简介。', { name: '操作系统' }, 409],
  ] as const;
  for (const [filename, text, fields, status] of cases) {
    const response = await upload(app, filename, text, fields);
    assert.equal(response.statusCode, status, response.body);
  }
  const invalidSelection = await app.inject({ method: 'POST', url: '/api/experiments', payload: {
    title: '文件读写', environment: 'Python', manualId: 'course-manual', courseIds: ['unknown'],
  } });
  assert.equal(invalidSelection.statusCode, 400, invalidSelection.body);
  assert.equal(embeddings, 0);

  const counts = () => ['courses', 'course_documents', 'course_chunks'].map(table =>
    db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count);
  const before = counts();
  const failed = await upload(app, 'notes.md', '没有保存的课程资料。'.repeat(100), { name: '中途失败的课程' });
  assert.equal(failed.statusCode, 503, failed.body);
  assert.equal(embeddings, 2);
  assert.deepEqual(counts(), before);
});
