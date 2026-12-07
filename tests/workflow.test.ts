import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelCaller } from '../src/server/model.ts';

const testDir = mkdtempSync(join(tmpdir(), 'labmate-test-'));
process.env.LABMATE_DATA_DIR = testDir;
const { extractDocument, makeChunks } = await import('../src/server/documents.ts');
const { rankChunks, vectorBuffer } = await import('../src/server/embedding.ts');
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');

const fixture = (name: string) => readFileSync(join(process.cwd(), 'tests/fixtures', name));
const fakeEmbed = async (text: string) => new Float32Array([text.length % 17 + 1, [...text].filter(char => /[\u4e00-\u9fff]/.test(char)).length + 1, 1]);
const fakeModel: ModelCaller = async ({ task, user }) => {
  if (task === 'generatePlan') {
    return { goal: '读取文件并统计行数', prerequisites: ['Python'], steps: [{ id: 'step-1', title: '编写程序', instruction: '读取 input.txt 并统计行数', check: '输出正确的行数' }], acceptanceCriteria: ['输出正确的行数'], pitfalls: [] };
  }
  if (task === 'proposeRevision') {
    const input = JSON.parse(user);
    return { rationale: '根据当前环境加入文件创建步骤', plan: { ...input.plan, steps: [...input.plan.steps, { id: 'step-2', title: '创建输入文件', instruction: '创建 input.txt', check: '文件存在' }] } };
  }
  if (task === 'summarizeExperiment') return { summary: '完成了实验中的部分步骤，并做了静态分析。', strengths: ['记录了执行进度'], weaknesses: ['需要检查文件路径'], suggestions: ['复习相对路径'] };
  return { answer: '请检查文件路径。', suggestedActions: ['确认 input.txt 位于当前目录'], inference: '路径问题需根据你的本机环境确认。' };
};

test('PDF 和 DOCX 解析与向量检索正常', async () => {
  const docx = await extractDocument('manual.docx', fixture('manual.docx'));
  const pdf = await extractDocument('manual.pdf', fixture('manual.pdf'));
  assert.ok(docx.some(item => item.text.includes('统计行数')));
  assert.ok(docx[0].locator.startsWith('段落'));
  assert.ok(pdf[0].text.includes('Python file handling lab'));
  assert.equal(pdf[0].locator, '第 1 页');
  const chunks = makeChunks('manual-1', docx);
  chunks.forEach((chunk, index) => chunk.embedding = vectorBuffer(new Float32Array(index === 0 ? [1, 0] : [0, 1])));
  assert.equal(rankChunks(new Float32Array([1, 0]), chunks, 1)[0].id, chunks[0].id);
});

test('完整实验闭环可恢复状态，模型只做静态分析', async () => {
  const app = await createApp({ caller: fakeModel, embedder: fakeEmbed });
  const boundary = 'labmate-test-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="manual.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),
    fixture('manual.docx'), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upload = await app.inject({ method: 'POST', url: '/api/manuals', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
  assert.equal(upload.statusCode, 200, upload.body);
  const manualId = upload.json().id;
  const brokenApp = await createApp({ caller: async () => { throw new Error('模型暂不可用'); }, embedder: fakeEmbed });
  const failedCreate = await brokenApp.inject({ method: 'POST', url: '/api/experiments', payload: { manualId, title: '失败的实验', environment: '' } });
  assert.equal(failedCreate.statusCode, 503);
  assert.equal((await brokenApp.inject({ method: 'GET', url: '/api/experiments' })).json().length, 0);
  await brokenApp.close();
  const create = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId, title: '文件处理实验', environment: 'macOS, Python 3.11' } });
  assert.equal(create.statusCode, 200, create.body);
  const experimentId = create.json().id;
  const firstStep = create.json().plan.steps[0];
  assert.equal('sourceChunkIds' in firstStep, false);
  const progress = await app.inject({ method: 'PATCH', url: `/api/experiments/${experimentId}/steps/${firstStep.id}`, payload: { done: true, note: '得到正确的行数' } });
  assert.equal(progress.statusCode, 200, progress.body);
  const answer = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/messages`, payload: { kind: 'question', question: '为何找不到文件？' } });
  assert.equal(answer.statusCode, 200, answer.body);
  assert.equal(answer.json().answer, '请检查文件路径。');
  assert.equal('suggestedActions' in answer.json(), false);
  assert.equal('inference' in answer.json(), false);
  assert.ok(answer.json().id);
  assert.equal('sources' in answer.json(), false);
  assert.equal('referenceChunkIds' in answer.json(), false);
  const removedDebug = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/messages`, payload: { kind: 'debug', question: '这个模式应已移除' } });
  assert.equal(removedDebug.statusCode, 400);
  const revision = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/messages`, payload: { kind: 'revision', question: '先创建输入文件' } });
  assert.equal(revision.statusCode, 200, revision.body);
  const apply = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/revisions/${revision.json().revisionId}/apply` });
  assert.equal(apply.statusCode, 200, apply.body);
  assert.equal(apply.json().currentVersion, 2);
  const reopened = await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` });
  assert.equal(reopened.json().progress[firstStep.id].done, true);
  assert.equal(reopened.json().messages[0].question, '为何找不到文件？');
  assert.equal(reopened.json().messages[0].result.answer, '请检查文件路径。');
  assert.deepEqual(reopened.json().messages[0].result, { answer: '请检查文件路径。' });
  assert.equal(reopened.json().versions.length, 2);
  assert.equal('sourceChunkIds' in reopened.json().versions[0].plan.steps[0], false);
  const finish = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/finish` });
  assert.equal(finish.statusCode, 200, finish.body);
  assert.equal(finish.json().completed, 1);
  assert.equal(finish.json().total, 2);
  assert.equal(finish.json().messages.length, 1);
  assert.equal(finish.json().codeAnalyses.length, 0);
  assert.equal(finish.json().codeIssueCounts['逻辑错误'], 0);
  const completed = await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` });
  assert.equal(completed.json().status, 'finished');
  assert.equal(completed.json().report.completed, 1);
  const second = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId, title: '进行中的实验', environment: '' } });
  assert.equal(second.statusCode, 200, second.body);
  const activeId = second.json().id;
  const deleteShared = await app.inject({ method: 'DELETE', url: `/api/experiments/${activeId}` });
  assert.equal(deleteShared.statusCode, 200, deleteShared.body);
  assert.equal(deleteShared.json().manualDeleted, false);
  assert.equal((await app.inject({ method: 'GET', url: '/api/manuals' })).json()[0].experimentCount, 1);
  assert.ok((db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE manual_id = ?').get(manualId) as { count: number }).count > 0);
  assert.equal((await app.inject({ method: 'GET', url: `/api/experiments/${activeId}` })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/api/experiments' })).json().length, 1);
  const deleteLast = await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` });
  assert.equal(deleteLast.statusCode, 200, deleteLast.body);
  assert.equal(deleteLast.json().manualDeleted, true);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` })).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/api/experiments' })).json().length, 0);
  for (const table of ['versions', 'step_progress', 'messages', 'revisions', 'reports']) {
    assert.equal((db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE experiment_id = ?`).get(experimentId) as { count: number }).count, 0);
  }
  assert.equal((await app.inject({ method: 'GET', url: '/api/manuals' })).json().length, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE manual_id = ?').get(manualId) as { count: number }).count, 0);
  await app.close();
});

test('删除手册保护正在使用的资料，删除实验不清理无关的待用手册', async () => {
  const app = await createApp({ caller: fakeModel, embedder: fakeEmbed });
  const uploadManual = async () => {
    const boundary = 'labmate-manual-cleanup-boundary';
    const response = await app.inject({ method: 'POST', url: '/api/manuals', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="manual.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),
      fixture('manual.docx'), Buffer.from(`\r\n--${boundary}--\r\n`),
    ]) });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().id as string;
  };
  const pendingId = await uploadManual();
  const usedId = await uploadManual();
  const create = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId: usedId, title: '保护共享资料', environment: '' } });
  assert.equal(create.statusCode, 200, create.body);
  const experimentId = create.json().id;
  const blocked = await app.inject({ method: 'DELETE', url: `/api/manuals/${usedId}` });
  assert.equal(blocked.statusCode, 409, blocked.body);
  assert.equal((await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` })).statusCode, 200);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/experiments/missing' })).statusCode, 404);
  const deleted = await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` });
  assert.equal(deleted.statusCode, 200, deleted.body);
  assert.equal(deleted.json().manualDeleted, true);
  const remaining = (await app.inject({ method: 'GET', url: '/api/manuals' })).json();
  assert.deepEqual(remaining.map((manual: { id: string }) => manual.id), [pendingId]);
  assert.equal(remaining[0].experimentCount, 0);
  const removed = await app.inject({ method: 'DELETE', url: `/api/manuals/${pendingId}` });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE manual_id = ?').get(pendingId) as { count: number }).count, 0);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/manuals/${pendingId}` })).statusCode, 404);
  await app.close();
});

test('手册清理失败时实验及方案会一起回滚', async () => {
  const app = await createApp({ caller: fakeModel, embedder: fakeEmbed });
  const manualId = 'rollback-manual';
  db.prepare('INSERT INTO manuals(id, name, mime, created_at) VALUES (?, ?, ?, ?)').run(manualId, 'rollback.docx', 'application/docx', new Date().toISOString());
  db.prepare('INSERT INTO chunks(id, manual_id, locator, content, embedding) VALUES (?, ?, ?, ?, ?)').run('rollback-chunk', manualId, '段落 1', '读取文件并统计行数。', vectorBuffer(new Float32Array([1, 1, 1])));
  const create = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId, title: '事务回滚验证', environment: '' } });
  assert.equal(create.statusCode, 200, create.body);
  const experimentId = create.json().id;
  db.exec("CREATE TRIGGER reject_manual_cleanup BEFORE DELETE ON manuals BEGIN SELECT RAISE(ABORT, '模拟手册清理失败'); END");
  try {
    const failed = await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` });
    assert.equal(failed.statusCode, 400, failed.body);
    const restored = await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.equal(restored.json().versions.length, 1);
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM chunks WHERE manual_id = ?').get(manualId) as { count: number }).count, 1);
  } finally { db.exec('DROP TRIGGER reject_manual_cleanup'); }
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` })).statusCode, 200);
  await app.close();
});

process.on('exit', () => { db.close(); rmSync(testDir, { recursive: true, force: true }); });
