import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_INPUT_CHARS, type ModelCaller } from '../src/server/model.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'labmate-state-test-'));
process.env.LABMATE_DATA_DIR = dataDir;
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');
const { vectorBuffer } = await import('../src/server/embedding.ts');

const plan = {
  goal: '完成文件处理实验',
  steps: [
    { id: 'model-id', title: '阅读输入', instruction: '读入文件', check: '读到整份文件' },
    { id: 'model-id', title: '处理文件', instruction: '统计行数', check: '得到总行数' },
    { title: '验证输出', instruction: '查看输出', check: '输出匹配预期' },
  ],
};
const narrative = { summary: '总结已保存的实验记录。', strengths: [], weaknesses: [], suggestions: [] };
const fakeEmbed = async () => new Float32Array([1, 1, 1]);
const fakeModel: ModelCaller = async ({ task, user }) => {
  switch (task) {
    case 'generatePlan': return plan;
    case 'answerQuestion': return { answer: '检查文件路径。' };
    case 'proposeRevision': return { rationale: '根据反馈调整', plan: JSON.parse(user).plan };
    case 'analyzeCode': return { answer: '读取了指定文件。', summary: '检查文件读取函数。' };
    case 'summarizeExperiment': return narrative;
    case 'readContext': return { notes: '记录了准备、计数和验证步骤。' };
  }
};

function seedManual() {
  const manualId = randomUUID();
  db.prepare('INSERT INTO manuals VALUES (?, ?, ?, ?)').run(manualId, '实验手册.docx', 'application/docx', new Date().toISOString());
  db.prepare('INSERT INTO chunks VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(), manualId, '段落 1', '完整读取输入文件后统计行数，记录结果，再确认输出正确。',
    vectorBuffer(new Float32Array([1, 1, 1])),
  );
  return manualId;
}

async function fixture(t: TestContext, caller: ModelCaller = fakeModel) {
  const app = await createApp({ caller, embedder: fakeEmbed });
  t.after(() => app.close());
  const created = await app.inject({
    method: 'POST', url: '/api/experiments',
    payload: { manualId: seedManual(), title: '文件处理实验', environment: 'Python' },
  });
  assert.equal(created.statusCode, 200, created.body);
  const experiment = created.json();
  return { app, experiment, url: `/api/experiments/${experiment.id}` };
}

function pauseModel() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    waiting: entered.promise, release: () => released.resolve(),
    pause: () => { entered.resolve(); return released.promise; },
  };
}

test('新方案由后端分配 ID，修订和旧草稿只为未变化的步骤保留进度', async t => {
  const { app, experiment, url } = await fixture(t, async request => {
    if (request.task !== 'proposeRevision') return fakeModel(request);
    const { plan } = JSON.parse(request.user);
    const [first, second] = plan.steps;
    return { rationale: '调整实验', plan: { ...plan, steps: [{ ...first, title: '更改标题' }, first, first, second] } };
  });
  const original = experiment.plan.steps;
  const [first, second, removed] = original;
  assert.equal(new Set(original.map((step: { id: string }) => step.id)).size, 3);
  assert.ok(original.every((step: { id: string }) => step.id !== 'model-id'));
  for (const step of original) {
    const progress = await app.inject({ method: 'PATCH', url: `${url}/steps/${step.id}`, payload: { done: true, note: '已记录' } });
    assert.equal(progress.statusCode, 200, progress.body);
  }

  const revise = () => app.inject({ method: 'POST', url: `${url}/messages`, payload: { kind: 'revision', question: '调整实验' } });
  const proposed = await revise();
  const otherDraft = await revise();
  assert.equal(proposed.statusCode, 200, proposed.body);
  assert.equal(otherDraft.statusCode, 200, otherDraft.body);
  const { plan: proposedPlan, revisionId } = proposed.json();
  assert.deepEqual(proposedPlan.steps.filter((step: { id: string }) => original.some((old: { id: string }) => old.id === step.id))
    .map((step: { id: string }) => step.id), [first.id, second.id]);
  const applied = await app.inject({ method: 'POST', url: `${url}/revisions/${revisionId}/apply` });
  assert.equal(applied.statusCode, 200, applied.body);
  assert.deepEqual(applied.json().plan, proposedPlan);
  assert.equal((await app.inject({ method: 'POST', url: `${url}/revisions/${otherDraft.json().revisionId}/apply` })).statusCode, 409);

  db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'legacy-draft', experiment.id, 2, JSON.stringify({ ...proposedPlan, steps: [
      { ...removed, instruction: '历史 ID 对应了新的工作' }, { ...first, check: '改变了验收方式' }, first, first,
    ] }), '兼容旧草稿', 'pending', new Date().toISOString(),
  );
  const legacy = await app.inject({ method: 'POST', url: `${url}/revisions/legacy-draft/apply` });
  assert.equal(legacy.statusCode, 200, legacy.body);
  const detail = legacy.json();
  const ids = detail.plan.steps.map((step: { id: string }) => step.id);
  assert.equal(new Set(ids).size, 4);
  assert.equal(ids[2], first.id);
  assert.ok(!ids.includes(removed.id));
  assert.deepEqual(ids.map((id: string) => Boolean(detail.progress[id]?.done)), [false, false, true, false]);
  assert.deepEqual(detail.versions[2].plan.steps, original);
});

test('模型返回修订时，实验已切换版本则丢弃草稿', { timeout: 5000 }, async t => {
  const gate = pauseModel();
  const { app, url } = await fixture(t, async request => {
    if (request.task === 'proposeRevision' && JSON.parse(request.user).question === '延迟修订') await gate.pause();
    return fakeModel(request);
  });
  const revise = (question: string) => app.inject({ method: 'POST', url: `${url}/messages`, payload: { kind: 'revision', question } });
  const first = await revise('可确认的修订');
  const delayed = revise('延迟修订');
  await gate.waiting;
  const applied = await app.inject({ method: 'POST', url: `${url}/revisions/${first.json().revisionId}/apply` });
  gate.release();
  assert.equal(applied.statusCode, 200, applied.body);
  assert.equal((await delayed).statusCode, 409);
  assert.deepEqual((await app.inject({ url })).json().pending, []);
});

test('实验结束后，仍在生成的回答不能写入问答记录', { timeout: 5000 }, async t => {
  const gate = pauseModel();
  const { app, url } = await fixture(t, async request => {
    if (request.task === 'answerQuestion') await gate.pause();
    return fakeModel(request);
  });
  const answer = app.inject({ method: 'POST', url: `${url}/messages`, payload: { kind: 'question', question: '文件在哪里？' } });
  await gate.waiting;
  const finished = await app.inject({ method: 'POST', url: `${url}/finish` });
  gate.release();
  assert.equal(finished.statusCode, 200, finished.body);
  assert.equal((await answer).statusCode, 409);
  assert.deepEqual((await app.inject({ url })).json().messages, []);
});

test('删除实验后，迟到的代码分析返回 404', { timeout: 5000 }, async t => {
  const gate = pauseModel();
  const workspace = mkdtempSync(join(tmpdir(), 'labmate-state-workspace-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  writeFileSync(join(workspace, 'main.py'), 'print("hello")\n');
  const { app, experiment, url } = await fixture(t, async request => {
    if (request.task === 'analyzeCode') await gate.pause();
    return fakeModel(request);
  });
  const analysis = app.inject({
    method: 'POST', url: `${url}/code-analyses`, payload: { path: workspace, question: '解释入口文件' },
  });
  await gate.waiting;
  const removed = await app.inject({ method: 'DELETE', url });
  gate.release();
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal((await analysis).statusCode, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM code_analyses WHERE experiment_id = ?').get(experiment.id)?.count, 0);
});

test('总结生成期间保存新进度时，旧总结无法关闭实验，重试使用新记录', { timeout: 5000 }, async t => {
  const gate = pauseModel();
  let summaries = 0;
  const { app, experiment, url } = await fixture(t, async request => {
    if (request.task === 'summarizeExperiment' && ++summaries === 1) await gate.pause();
    return fakeModel(request);
  });
  const finish = () => app.inject({ method: 'POST', url: `${url}/finish` });
  const stale = finish();
  await gate.waiting;
  const updated = await app.inject({
    method: 'PATCH', url: `${url}/steps/${experiment.plan.steps[0].id}`, payload: { done: true, note: '刚保存的执行记录' },
  });
  gate.release();
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal((await stale).statusCode, 409);
  const detail = (await app.inject({ url })).json();
  assert.equal(detail.status, 'active');
  assert.equal(detail.report, null);
  const retried = await finish();
  assert.equal(retried.statusCode, 200, retried.body);
  assert.equal(retried.json().completed, 1);
  assert.equal(retried.json().steps[0].note, '刚保存的执行记录');
});

test('并发和重复结束请求读取唯一保存的报告', { timeout: 5000 }, async t => {
  const gates = [pauseModel(), pauseModel()];
  let summaries = 0;
  const { app, url } = await fixture(t, async request => {
    if (request.task !== 'summarizeExperiment') return fakeModel(request);
    const index = summaries++;
    await gates[index].pause();
    return { ...narrative, summary: `第 ${index + 1} 份总结结果`, completed: 99 };
  });
  const finish = () => app.inject({ method: 'POST', url: `${url}/finish` });
  const first = finish();
  await gates[0].waiting;
  const second = finish();
  await gates[1].waiting;
  gates[1].release();
  const saved = await second;
  gates[0].release();
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().summary, '第 2 份总结结果');
  assert.equal(saved.json().completed, 0);
  assert.deepEqual((await first).json(), saved.json());
  assert.deepEqual((await finish()).json(), saved.json());
  assert.equal(summaries, 2);
});

test('旧报告和缺少新字段的分析记录可直接读取', async t => {
  const { app, experiment, url } = await fixture(t, async request => {
    assert.equal(request.task, 'generatePlan');
    return fakeModel(request);
  });
  const generatedAt = '2026-01-01T00:00:00Z';
  const oldReport = {
    completed: 2, total: 3, summary: '旧实验报告', strengths: [], weaknesses: [], suggestions: [],
    versions: [{ number: 1, rationale: '旧实验方案' }], generatedAt,
  };
  db.prepare('UPDATE experiments SET status = ? WHERE id = ?').run('finished', experiment.id);
  db.prepare('INSERT INTO reports VALUES (?, ?, ?)').run(experiment.id, JSON.stringify(oldReport), generatedAt);
  db.prepare('INSERT INTO code_analyses VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    randomUUID(), experiment.id, '/old-workspace', '旧分析需求', JSON.stringify({ included: [], omitted: [] }),
    JSON.stringify({ summary: '旧版静态分析' }), generatedAt,
  );
  const detail = await app.inject({ url });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.deepEqual(detail.json().report, oldReport);
  assert.deepEqual(detail.json().codeAnalyses[0].result, {
    answer: '', summary: '旧版静态分析', findings: [], planAlignment: '',
  });
  assert.deepEqual((await app.inject({ method: 'POST', url: `${url}/finish` })).json(), oldReport);
});

test('长总结分批处理记录，失败时可重试，报告保留数据库统计和原始事实', async t => {
  const read = new Set<number>();
  let fail = true;
  const { app, experiment, url } = await fixture(t, async request => {
    assert.ok(request.system.length + request.user.length <= MODEL_INPUT_CHARS);
    if (request.task === 'readContext') {
      for (const { content } of JSON.parse(request.user).documents) {
        for (const match of content.matchAll(/RECORD_(\d+)_END/g)) read.add(Number(match[1]));
      }
      if (fail && read.has(18)) throw new Error('模拟阅读失败');
      return { notes: '记录了学生提问和实验验收。' };
    }
    if (request.task === 'summarizeExperiment') {
      const summaryInput = JSON.parse(request.user);
      assert.ok(summaryInput.notes);
      assert.equal(summaryInput.completed, 0);
      assert.equal(summaryInput.codeIssueCounts['逻辑错误'], 0);
      assert.equal(read.size, 20);
    }
    return fakeModel(request);
  });
  for (let index = 0; index < 20; index++) {
    db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      randomUUID(), experiment.id, 'question', `RECORD_${index}_END${'手册问题'.repeat(800)}`,
      '', '', JSON.stringify({ answer: '相关说明'.repeat(350) }), '2026-01-01T00:00:00Z',
    );
  }
  const finish = () => app.inject({ method: 'POST', url: `${url}/finish` });
  assert.equal((await finish()).statusCode, 503);
  assert.equal((await app.inject({ url })).json().report, null);
  assert.equal((await app.inject({ url })).json().status, 'active');
  read.clear();
  fail = false;
  const report = await finish();
  assert.equal(report.statusCode, 200, report.body);
  assert.equal(report.json().messages.length, 20);
  assert.ok(report.json().messages[19].question.startsWith('RECORD_19_END'));
});

test('总结分批读取早期问答、全部静态分析和旧方案执行记录', async t => {
  const readAnalyses = new Set<string>();
  const readSources = new Set<string>();
  const markers = ['ARCHIVED_DATASET', 'EARLY_ANSWER_TAIL', 'EARLY_STATIC_DETAIL'];
  const { app, experiment, url } = await fixture(t, async request => {
    assert.ok(request.system.length + request.user.length <= MODEL_INPUT_CHARS);
    const input = JSON.parse(request.user);
    if (request.task === 'readContext') {
      const batchText = input.documents.map(({ content }: { content: string }) => content).join('\n');
      for (const match of batchText.matchAll(/ANALYSIS_(\d+)_QUESTION/g)) readAnalyses.add(match[1]);
      const foundMarkers = markers.filter(marker => batchText.includes(marker));
      for (const marker of foundMarkers) readSources.add(marker);
      assert.match(input.purpose, /静态分析发现.*不能作为问题已解决或运行已验证的依据/);
      return { notes: ['本批实验记录', ...foundMarkers].join(' ') };
    }
    if (request.task === 'summarizeExperiment') {
      assert.equal(input.completed, 1);
      assert.equal(input.total, 2);
      assert.equal(input.codeAnalysisCount, 12);
      assert.equal(readAnalyses.size, 12);
      assert.deepEqual(readSources, new Set(markers));
      for (const marker of markers) assert.ok(input.notes.includes(marker));
      assert.match(request.system, /只有学生明确记录了处理结果或相应的验证结果/);
      return { ...narrative, summary: '早期静态分析发现了输入路径问题，尚未记录修复结果。' };
    }
    return fakeModel(request);
  });

  const [archived, retained] = experiment.plan.steps;
  for (const [stepId, note] of [[archived.id, '选定 ARCHIVED_DATASET.csv'], [retained.id, '已记录处理结果']]) {
    const progress = await app.inject({ method: 'PATCH', url: `${url}/steps/${stepId}`, payload: { done: true, note } });
    assert.equal(progress.statusCode, 200, progress.body);
  }
  const revisionId = randomUUID();
  const revisedPlan = { ...experiment.plan, steps: experiment.plan.steps.slice(1) };
  db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    revisionId, experiment.id, experiment.currentVersion, JSON.stringify(revisedPlan), '保留后续步骤', 'pending', new Date().toISOString(),
  );
  const apply = await app.inject({ method: 'POST', url: `${url}/revisions/${revisionId}/apply` });
  assert.equal(apply.statusCode, 200, apply.body);

  const time = '2026-01-01T00:00:00Z';
  db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    randomUUID(), experiment.id, 'question', '早期排查的问题', '', '',
    JSON.stringify({ answer: `${'问答正文'.repeat(450)} EARLY_ANSWER_TAIL` }), time,
  );
  const insertAnalysis = db.prepare('INSERT INTO code_analyses VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (let index = 0; index < 12; index++) {
    insertAnalysis.run(
      randomUUID(), experiment.id, '/workspace', `ANALYSIS_${index}_QUESTION`,
      JSON.stringify({ included: [{ path: 'main.py' }], omitted: [] }),
      JSON.stringify({
        answer: '较长的静态分析记录'.repeat(475), summary: '静态检查报告'.repeat(200), findings: [{
          file: 'main.py', category: '逻辑错误', severity: '中', title: '输入路径问题',
          detail: index === 0 ? 'EARLY_STATIC_DETAIL' : '使用了工作目录中的文件。',
        }],
      }), time,
    );
  }

  const finished = await app.inject({ method: 'POST', url: `${url}/finish` });
  assert.equal(finished.statusCode, 200, finished.body);
  const report = finished.json();
  assert.equal(report.completed, 1);
  assert.equal(report.total, 2);
  assert.equal(report.codeAnalyses.length, 12);
  assert.equal(report.codeAnalyses.at(-1).question, 'ANALYSIS_0_QUESTION');
  assert.equal(report.codeIssueCounts['逻辑错误'], 12);
  assert.match(report.summary, /尚未记录修复结果/);
});

process.on('exit', () => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });
