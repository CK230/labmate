import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModel, MODEL_INPUT_CHARS, type ModelRequest } from '../src/server/model.ts';
import { analyzeCode, answerQuestion, proposeRevision } from '../src/server/model-tasks.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'labmate-course-assistance-'));
process.env.LABMATE_DATA_DIR = dataDir;
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');
const { vectorBuffer } = await import('../src/server/embedding.ts');
const mainDatabase = db.prepare('PRAGMA database_list').all().find(database => database.name === 'main');
assert.equal(realpathSync(String(mainDatabase?.file)), realpathSync(join(dataDir, 'labmate.sqlite')));

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const plan = { goal: '保存实验结果', prerequisites: [], steps: [{ id: 'write', title: '保存数据', instruction: '将结果写入 result.tsv', check: '验证字段' }], acceptanceCriteria: [], pitfalls: [] };
const codeResult = { answer: '保留手册规定的 TSV 格式。', summary: '检查输出格式。', findings: [], planAlignment: '遵循手册。' };
const question = '如何保存本次实验数据？';

test('多课程检索保留原有手册排名并持久化三种任务的实际资料', async t => {
  const existingEvidence = ['本次实验必须保存 result.tsv。', '字段用制表符分隔。', '保留第一行表头。', '采用 UTF-8 编码。', '按编号排序。', '与测试文件逐行比较。'];
  db.prepare('INSERT INTO manuals VALUES (?, ?, ?, ?)').run('manual', '手册.pdf', 'application/pdf', '2026-01-01');
  existingEvidence.forEach((content, index) => {
    db.prepare('INSERT INTO chunks VALUES (?, ?, ?, ?, ?)').run(`chunk${index}`, 'manual', '第 1 页', content,
      vectorBuffer(new Float32Array([1, index, 0])));
  });

  const calls: ModelRequest[] = [];
  const queryCalls: string[] = [];
  const app = await createApp({
    embedder: async text => {
      if (text.startsWith(question)) queryCalls.push(text);
      return text.startsWith('无关问题') ? new Float32Array([0, 0, 1]) : new Float32Array([1, 0, 0]);
    },
    caller: async request => {
      calls.push(request);
      if (request.task === 'generatePlan') return plan;
      if (request.task === 'proposeRevision') return { rationale: '按手册调整', plan };
      if (request.task === 'analyzeCode') return codeResult;
      return { answer: '按手册保存 TSV。', courseReferences: [{ title: '模型虚构的资料' }] };
    },
  });
  t.after(() => app.close());

  const importCourse = async (name: string) => {
    const boundary = 'course-test-boundary';
    const payload = [
      `--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n${name}\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="course-notes.md"\r\nContent-Type: text/markdown\r\n\r\n`,
      `通用讲义中使用 **JSON** 保存结构化结果。示例仅说明序列化的原理，与任何实验的提交格式或验收步骤无关。\r\n--${boundary}--\r\n`,
    ].join('');
    const response = await app.inject({ method: 'POST', url: '/api/courses/import', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    assert.ok(response.statusCode < 300, response.body);
    return response.json().course.id as string;
  };
  const first = await importCourse('资料甲');
  const second = await importCourse('资料乙');
  await importCourse('未选课程');

  const create = async (courseIds?: string[]) => {
    const response = await app.inject({ method: 'POST', url: '/api/experiments', payload: { title: '文件实验', environment: '', manualId: 'manual', courseIds } });
    assert.equal(response.statusCode, 200, response.body);
    const input = JSON.parse(calls.at(-1)!.user);
    assert.equal(input.manual, existingEvidence.join('\n\n'));
    assert.equal('courseEvidence' in input, false);
    return response.json().id as string;
  };
  const plainId = await create();
  const experimentId = await create([first, second]);
  const send = (id: string, kind: 'question' | 'revision', text = question) => app.inject({
    method: 'POST', url: `/api/experiments/${id}/messages`, payload: { kind, question: text },
  });

  const baseline = await send(plainId, 'question');
  assert.equal(baseline.statusCode, 200, baseline.body);
  const baselineInput = JSON.parse(calls.at(-1)!.user);
  assert.deepEqual(baselineInput.evidence, existingEvidence.slice(0, 5));
  assert.equal('courseReferences' in baseline.json(), false);

  const verifyEvidence = (response: { statusCode: number; body: string }, task: string) => {
    assert.equal(response.statusCode, 200, response.body);
    const call = calls.at(-1)!;
    assert.equal(call.task, task);
    assert.match(call.system, /冲突时采用手册/);
    const input = JSON.parse(call.user);
    assert.deepEqual(input.evidence, baselineInput.evidence);
    const references: { courseId: string; source: string; content: string }[] = input.courseEvidence;
    assert.deepEqual(new Set(references.map(item => item.courseId)), new Set([first, second]));
    assert.ok(references.every(item => item.source.endsWith('.md') && item.content.includes('JSON')));
    return references;
  };

  const answer = await send(experimentId, 'question');
  const answerReferences = verifyEvidence(answer, 'answerQuestion');
  assert.deepEqual(answer.json().courseReferences, answerReferences);

  const revision = await send(experimentId, 'revision');
  const revisionReferences = verifyEvidence(revision, 'proposeRevision');
  assert.deepEqual(revision.json().courseReferences, revisionReferences);
  assert.deepEqual(JSON.parse(calls.at(-1)!.user).memory.messages, [{
    id: answer.json().id, createdAt: answer.json().createdAt, question, result: { answer: '按手册保存 TSV。' },
  }]);

  const workspace = join(dataDir, 'workspace');
  mkdirSync(workspace);
  writeFileSync(join(workspace, 'save.py'), 'print("result.tsv")\n');
  const analysis = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/code-analyses`, payload: { path: workspace, question, errorLog: '实验输出格式不符。', files: ['save.py'] } });
  const analysisReferences = verifyEvidence(analysis, 'analyzeCode');
  assert.deepEqual(analysis.json().result.courseReferences, analysisReferences);
  assert.deepEqual(queryCalls, [question, question, question, `${question}\n实验输出格式不符。`]);

  const irrelevant = await send(experimentId, 'question', '无关问题：什么是月相？');
  assert.equal(irrelevant.statusCode, 200, irrelevant.body);
  assert.equal('courseEvidence' in JSON.parse(calls.at(-1)!.user), false);
  assert.equal('courseReferences' in irrelevant.json(), false);

  const details = (await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` })).json();
  assert.deepEqual(details.messages[0].result.courseReferences, answerReferences);
  assert.deepEqual(details.pending[0].courseReferences, revisionReferences);
  assert.deepEqual(details.codeAnalyses[0].result.courseReferences, analysisReferences);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` })).statusCode, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM revision_course_references').get()!.count, 0);
  const courses = (await app.inject({ method: 'GET', url: '/api/courses' })).json();
  assert.ok(courses.some((course: { id: string }) => course.id === first));
});

test('课程资料使用剩余预算，代码分批时只进入综合请求', async () => {
  const reference = { courseId: 'databases', courseName: '数据库原理', cardId: 'normalization', title: '规范化', content: '规范化有助于减少重复。' };
  const second = { ...reference, cardId: 'large', content: '长课程资料'.repeat(MODEL_INPUT_CHARS) };
  const input = {
    question, environment: '', plan, evidence: ['以 TSV 保存'], courseEvidence: [reference, second],
    memory: { steps: [], archivedSteps: [], messages: [], codeAnalyses: [], versions: [] },
  };
  const received: Record<string, unknown>[] = [];
  const model = createModel(async ({ task, system, user }) => {
    assert.ok(system.length + user.length <= MODEL_INPUT_CHARS);
    received.push(JSON.parse(user));
    if (task === 'answerQuestion') return { answer: '按手册操作' };
    if (task === 'proposeRevision') return { rationale: '保留手册规定', plan };
    return codeResult;
  });
  assert.deepEqual((await answerQuestion(input, model)).courseReferences, [reference]);
  assert.deepEqual((await proposeRevision(input, model)).courseReferences, [reference]);
  const code = await analyzeCode({
    ...input, errorLog: '',
    workspace: { tree: 'main.py', files: [{ path: 'main.py', language: 'Python', content: 'x = 1\n'.repeat(15000), truncated: false }] },
  }, model);
  assert.ok(code.batchCount > 1);
  assert.deepEqual(code.courseReferences, [reference]);
  assert.ok(received.filter(item => item.mode === 'read').every(item => !('courseEvidence' in item)));
  assert.deepEqual(received.at(-1)!.courseEvidence, [reference]);
});
