import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelCaller, ModelRequest } from '../src/server/model.ts';
import type { Plan } from '../src/server/schema.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'labmate-memory-test-'));
process.env.LABMATE_DATA_DIR = dataDir;
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');
const { vectorBuffer } = await import('../src/server/embedding.ts');

const plan = {
  goal: '比较串行和并行的挖掘结果',
  steps: [
    { title: '准备数据集', instruction: '检查数据列', check: '记录输入数据' },
    { title: '编写并行算法', instruction: '在相同输入上比较结果', check: '两种结果一致' },
  ],
};
const fakeEmbed = async () => new Float32Array([1, 1, 1]);

type StudentMessage = {
  id: string; question: string; createdAt: string; result: { answer: string };
  stepId?: string; replyToMessageId?: string;
};
type Context = {
  question: string;
  plan: Plan;
  step?: { id: string };
  replyTo?: StudentMessage;
  memory: {
    steps: { id: string; note: string; title: string; updatedAt: string | null }[];
    messages: StudentMessage[];
    versions: { number: number; rationale: string }[];
  };
};

function context(request: ModelRequest): Context {
  return JSON.parse(request.user);
}

async function fixture(t: TestContext, answer: ModelCaller) {
  const requests: ModelRequest[] = [];
  const caller: ModelCaller = async request => {
    if (request.task === 'generatePlan') return plan;
    requests.push(request);
    return answer(request);
  };
  const app = await createApp({ caller, embedder: fakeEmbed });
  t.after(() => app.close());
  const manualId = randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO manuals VALUES (?, ?, ?, ?)').run(manualId, '实验四.docx', 'application/docx', now);
  db.prepare('INSERT INTO chunks VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(), manualId, '实验要求', '自行准备数据集。串行和并行实现的数据挖掘结果须完全一致。',
    vectorBuffer(await fakeEmbed()),
  );
  const create = async (title: string) => {
    const response = await app.inject({
      method: 'POST', url: '/api/experiments', payload: { manualId, title, environment: 'Python' },
    });
    assert.equal(response.statusCode, 200, response.body);
    const experiment = response.json<{ id: string; plan: Plan }>();
    const url = `/api/experiments/${experiment.id}`;
    const ask = (question: string, anchors: { stepId?: string; replyToMessageId?: string } = {}) =>
      app.inject({ method: 'POST', url: `${url}/messages`, payload: { kind: 'question', question, ...anchors } });
    const saveNote = async (note: string) => {
      const response = await app.inject({
        method: 'PATCH', url: `${url}/steps/${experiment.plan.steps[0].id}`, payload: { done: true, note },
      });
      assert.equal(response.statusCode, 200, response.body);
    };
    return { experiment, url, ask, saveNote };
  };
  return { app, create, requests };
}

function addUnrelatedQuestions(experimentId: string) {
  const statement = db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const createdAt = new Date().toISOString();
  for (let index = 0; index < 14; index++) {
    statement.run(randomUUID(), experimentId, 'question', `无关提问 ${index}`, '', '',
      JSON.stringify({ answer: '无关回答' }), createdAt);
  }
}

test('已保存的数据集和字段进入后续步骤问答，编辑和清空后重新读取', async t => {
  const { create, requests } = await fixture(t, async request => {
    const selected = context(request).memory.steps.find(step => step.note)?.note;
    return { answer: selected ? `沿用准备数据集步骤的记录：${selected}` : '请告知所选数据集。' };
  });
  const { experiment, ask, saveNote } = await create('执行记录记忆');
  const [prepare, implement] = experiment.plan.steps;
  const firstChoice = '已选 groceries.csv，交易字段是 basket_id 和 item。';
  await saveNote(firstChoice);
  addUnrelatedQuestions(experiment.id);

  const initial = await ask('怎么给出并行实现代码？', { stepId: implement.id });
  assert.equal(initial.statusCode, 200, initial.body);
  assert.match(initial.json().answer, /groceries\.csv.*basket_id.*item/);
  assert.equal(context(requests.at(-1)!).step?.id, implement.id);
  const saved = context(requests.at(-1)!).memory.steps.find(step => step.id === prepare.id);
  assert.equal(saved?.note, firstChoice);
  assert.equal(saved?.title, '准备数据集');
  assert.ok(saved?.updatedAt);

  const secondChoice = '改用 retail.csv，交易字段是 order_no 和 product_id。';
  await saveNote(secondChoice);
  const edited = await ask('现在怎样写并行实现？');
  assert.equal(edited.statusCode, 200, edited.body);
  assert.match(edited.json().answer, /retail\.csv.*order_no.*product_id/);
  assert.equal(context(requests.at(-1)!).memory.steps.find(step => step.id === prepare.id)?.note, secondChoice);

  await saveNote('');
  const cleared = await ask('现在应该读什么文件？');
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().answer, '请告知所选数据集。');
  assert.ok(!context(requests.at(-1)!).memory.steps.some(step => step.note));
});

test('早期问答仍携带明确选择，方案修订可因冲突请求澄清', async t => {
  const selection = '这次实验我选 market.csv，字段是 transaction_id。';
  const conflicting = '并行实现我用 inventory.csv，字段是 item_id。';
  const replacement = '原先的选择作废，串行和并行都改用 inventory.csv。';
  const clarification = '请确认 inventory.csv 是否替换 market.csv。';
  const { app, create, requests } = await fixture(t, async request => {
    const input = context(request);
    if ([selection, conflicting, replacement].includes(input.question)) return { answer: '已了解你的说明。' };
    const questions = input.memory.messages.map(message => message.question);
    assert.ok(questions.includes(selection));
    const hasConflict = questions.includes(conflicting) && !questions.includes(replacement);
    if (request.task === 'proposeRevision') {
      return hasConflict ? { clarification } : { rationale: '沿用学生已选的数据集。', plan: input.plan };
    }
    if (hasConflict) return { answer: clarification };
    return { answer: questions.includes(replacement) ? '读取 inventory.csv，再运行并行算法。' : '读取 market.csv 的 transaction_id。' };
  });
  const { experiment, ask, url } = await create('问答记忆');
  const initial = await ask(selection);
  assert.equal(initial.statusCode, 200, initial.body);
  addUnrelatedQuestions(experiment.id);

  const code = await ask('请写并行代码。');
  assert.equal(code.statusCode, 200, code.body);
  assert.match(code.json().answer, /market\.csv.*transaction_id/);
  const initialMessage = context(requests.at(-1)!).memory.messages.find(message => message.id === initial.json().id);
  assert.equal(initialMessage?.question, selection);
  assert.equal(initialMessage?.result.answer, '已了解你的说明。');
  assert.ok(initialMessage?.createdAt);

  assert.equal((await ask(conflicting)).statusCode, 200);
  const conflict = await ask('用确定的数据集给出代码。');
  assert.equal(conflict.statusCode, 200, conflict.body);
  assert.equal(conflict.json().answer, clarification);
  const revise = () => app.inject({
    method: 'POST', url: `${url}/messages`, payload: { kind: 'revision', question: '调整步骤来使用这个数据集。' },
  });
  const unresolved = await revise();
  assert.equal(unresolved.statusCode, 422, unresolved.body);
  assert.equal(unresolved.json().error, clarification);
  assert.deepEqual((await app.inject({ url })).json().pending, []);

  assert.equal((await ask(replacement)).statusCode, 200);
  const resolved = await ask('给出并行实现。');
  assert.equal(resolved.statusCode, 200, resolved.body);
  assert.match(resolved.json().answer, /inventory\.csv/);
  assert.equal((await revise()).statusCode, 200);
});

test('追问带上指定的旧回答，共用手册的实验也不能互相引用记录', async t => {
  const { create, requests } = await fixture(t, async () => ({ answer: '回答实验中的问题。' }));
  const first = await create('第一个实验');
  const second = await create('第二个实验');
  await first.saveNote('第一个实验专用的 first-private.csv。');
  const original = await first.ask('第一条问题，稍后还要回来看。');
  assert.equal(original.statusCode, 200, original.body);
  const messageId = original.json().id;
  addUnrelatedQuestions(first.experiment.id);

  const followUp = await first.ask('为什么这样做？', { replyToMessageId: messageId });
  assert.equal(followUp.statusCode, 200, followUp.body);
  const parent = context(requests.at(-1)!).replyTo;
  assert.equal(parent?.id, messageId);
  assert.equal(parent?.question, '第一条问题，稍后还要回来看。');
  assert.equal(parent?.result.answer, '回答实验中的问题。');

  const later = await first.ask('整理前面的讨论。');
  assert.equal(later.statusCode, 200, later.body);
  const savedFollowUp = context(requests.at(-1)!).memory.messages.find(message => message.id === followUp.json().id);
  assert.equal(savedFollowUp?.replyToMessageId, messageId);

  const normal = await second.ask('我应该使用什么数据集？');
  assert.equal(normal.statusCode, 200, normal.body);
  assert.doesNotMatch(requests.at(-1)!.user, /first-private\.csv|第一条问题/);
  const requestCount = requests.length;
  assert.equal((await second.ask('能引用别的实验的步骤吗？', { stepId: first.experiment.plan.steps[0].id })).statusCode, 400);
  assert.equal((await second.ask('能引用别的实验的回答吗？', { replyToMessageId: messageId })).statusCode, 400);
  assert.equal(requests.length, requestCount);
});

test('代码分析和方案修订接收实验记忆，后续问答找回已保存的分析和版本', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'labmate-memory-code-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  writeFileSync(join(workspace, 'main.py'), 'data_file = "code-input.csv"\n');
  const staticObservation = '代码使用 code-input.csv，没有采用学生选择。';
  const { app, create, requests } = await fixture(t, async request => {
    if (request.task === 'analyzeCode') return { answer: staticObservation, summary: staticObservation };
    if (request.task === 'proposeRevision') return { rationale: '在修订中保留数据集及其字段', plan: context(request).plan };
    return { answer: '查看先前的分析和方案调整。' };
  });
  const { ask, saveNote, url } = await create('跨功能记忆');
  await saveNote('确定用 shared-memory.csv 的 basket_id 字段。');
  assert.equal((await ask('我确认串行和并行使用相同输入。')).statusCode, 200);

  const analyzed = await app.inject({
    method: 'POST', url: `${url}/code-analyses`, payload: { path: workspace, question: '检查加载数据时使用的文件', files: ['main.py'] },
  });
  assert.equal(analyzed.statusCode, 200, analyzed.body);
  const analysisRequest = requests.at(-1)!;
  assert.equal(analysisRequest.task, 'analyzeCode');
  assert.match(analysisRequest.user, /data_file = .*code-input\.csv/);
  assert.ok(context(analysisRequest).memory.steps.some(step => step.note.includes('shared-memory.csv')));
  assert.ok(context(analysisRequest).memory.messages.some(message => message.question.includes('相同输入')));

  const revised = await app.inject({
    method: 'POST', url: `${url}/messages`, payload: { kind: 'revision', question: '依据代码分析调整步骤。' },
  });
  assert.equal(revised.statusCode, 200, revised.body);
  const revisionRequest = requests.at(-1)!;
  assert.equal(revisionRequest.task, 'proposeRevision');
  assert.ok(context(revisionRequest).memory.steps.some(step => step.note.includes('shared-memory.csv')));
  assert.ok(revisionRequest.user.includes(staticObservation));
  const applied = await app.inject({ method: 'POST', url: `${url}/revisions/${revised.json().revisionId}/apply` });
  assert.equal(applied.statusCode, 200, applied.body);

  const recalled = await ask('之前为什么调整输入相关步骤？');
  assert.equal(recalled.statusCode, 200, recalled.body);
  assert.ok(requests.at(-1)!.user.includes(staticObservation));
  assert.ok(context(requests.at(-1)!).memory.versions.some(version => version.number === 2 && version.rationale === '在修订中保留数据集及其字段'));
});

process.on('exit', () => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });
