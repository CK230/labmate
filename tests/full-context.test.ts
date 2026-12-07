import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createModel, MODEL_INPUT_CHARS, type ModelCaller } from '../src/server/model.ts';
import { analyzeCode, answerQuestion, generatePlan, proposeRevision } from '../src/server/model-tasks.ts';
import { splitText, summarizeContext } from '../src/server/context.ts';

const plan = { goal: '完成全部任务', prerequisites: ['Python'], steps: [{ id: 'step-1', title: '执行实验', instruction: '依照手册操作', check: '通过全部验收' }], acceptanceCriteria: ['全部通过'], pitfalls: [] };
const emptyMemory = { steps: [], archivedSteps: [], messages: [], codeAnalyses: [], versions: [] };
const analysis = { answer: '已阅读所选代码。', summary: '模块负责数据处理。', findings: [], planAlignment: '符合要求' };
const chunks = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `chunk-${index}`, manualId: 'manual', locator: `段落 ${index}`, content: `任务${index}：${'完整实验要求'.repeat(100)}；验收${index}。` }));
const codeInput = (files: { path: string; content: string }[]) => ({
  question: '解释全部代码，检查末尾验收逻辑与跨文件调用', errorLog: '', environment: 'Python', plan,
  memory: emptyMemory, evidence: chunks(5).map(chunk => chunk.content),
  workspace: { tree: files.map(file => file.path).join('\n'), files: files.map(file => ({ ...file, language: 'Python', truncated: false })) },
});
const bounded = (system: string, user: string) => assert.ok(system.length + user.length <= MODEL_INPUT_CHARS, `request size ${system.length + user.length}`);

test('生成方案优先一次阅读超过旧分组长度的全部手册', async () => {
  const source = chunks(60);
  let calls = 0;
  const caller: ModelCaller = async ({ task, system, user }) => {
    calls++;
    bounded(system, user);
    assert.equal(task, 'generatePlan');
    const input = JSON.parse(user);
    for (const chunk of source) assert.ok(input.manual.includes(chunk.content));
    assert.equal(input.environment, '本机环境');
    return plan;
  };
  await generatePlan(source.map(chunk => chunk.content).join('\n\n'), '本机环境', createModel(caller));
  assert.equal(calls, 1);
});

test('长手册全部文字均分批进入模型，最后一批的要求参与生成方案', async () => {
  const source = chunks(360);
  const read: { content: string; startOffset: number; endOffset: number }[] = [];
  let readers = 0;
  const caller: ModelCaller = async ({ task, system, user }) => {
    bounded(system, user);
    const input = JSON.parse(user);
    if (task === 'readContext') {
      readers++;
      read.push(...input.documents);
      return { notes: input.documents.map((part: { content: string }) => part.content.match(/验收\d+。/g)?.join('') || '').join('') || '保留分段要求' };
    }
    assert.ok(input.manualNotes.includes('验收359。'));
    assert.ok(input.manualNotes.includes('验收0。'));
    return plan;
  };
  await generatePlan(source.map(chunk => chunk.content).join('\n\n'), '', createModel(caller));
  assert.ok(readers > 1);
  assert.equal(read.map(part => part.content).join(''), source.map(chunk => chunk.content).join('\n\n'));
  assert.equal(read[0].startOffset, 0);
});

test('原先被截断的代码和日志在容量内一次完整发送', async () => {
  const files = [{ path: 'main.py', content: `${'x = 1\n'.repeat(3200)}# MAIN_TAIL` }, { path: 'helper.py', content: `${'y = 2\n'.repeat(3200)}# HELPER_TAIL` }];
  const input = { ...codeInput(files), errorLog: `${'日志\n'.repeat(2200)}LOG_TAIL` };
  let calls = 0;
  const caller: ModelCaller = async ({ task, system, user }) => {
    calls++;
    bounded(system, user);
    const sent = JSON.parse(user);
    assert.equal(sent.errorLog, input.errorLog);
    assert.equal(sent.workspace.files[0].content, files[0].content);
    assert.equal(sent.workspace.files[1].content, files[1].content);
    assert.deepEqual(sent.plan, plan);
    return analysis;
  };
  assert.equal((await analyzeCode(input, createModel(caller))).batchCount, 1);
  assert.equal(calls, 1);
});

test('大项目带长实验记忆时仍分批读取全部源码，保持绝对行号', async () => {
  const files = Array.from({ length: 3 }, (_, index) => ({ path: `module-${index}.py`, content: `${'x = 1\n'.repeat(11000)}# TAIL_${index}\n` }));
  const choice = '我选择 groceries.csv，交易字段使用 basket_id。';
  const memory = {
    ...emptyMemory,
    messages: [{
      id: 'earliest-choice', createdAt: '2026-01-01', question: choice,
      result: { answer: '补充说明'.repeat(18000) },
    }],
  };
  const read = new Map<string, { content: string; startLine: number; startOffset: number; endOffset: number }[]>();
  let batchCalls = 0, synthesisCalls = 0, memoryReads = 0;
  const caller: ModelCaller = async ({ task, system, user }) => {
    bounded(system, user);
    const sent = JSON.parse(user);
    if (task === 'readContext') {
      memoryReads++;
      return { excerpts: sent.documents.filter(({ text }: { text: string }) => text.includes(choice))
        .map(({ index }: { index: number }) => ({ index, quote: choice })) };
    }
    assert.ok(user.includes(choice));
    if (sent.mode === 'read') {
      batchCalls++;
      const tails: string[] = [];
      for (const part of sent.workspace.files) {
        read.set(part.path, [...(read.get(part.path) || []), part]);
        const original = files.find(file => file.path === part.path)!;
        assert.equal(part.startLine, original.content.slice(0, part.startOffset).split('\n').length);
        assert.equal(part.content, original.content.slice(part.startOffset, part.endOffset));
        if (part.content.includes('TAIL_')) tails.push(part.content.match(/TAIL_\d/)![0]);
      }
      return { ...analysis, summary: `本批接口与文件关系：${tails.join(',')}` };
    }
    synthesisCalls++;
    assert.equal(sent.mode, 'synthesize');
    assert.equal(sent.analyses.length, batchCalls);
    for (let index = 0; index < 3; index++) assert.ok(user.includes(`TAIL_${index}`));
    return { ...analysis, findings: [{ file: 'module-2.py', lineStart: 11001, lineEnd: 11001, severity: '低', category: '代码质量', title: '末尾验收', detail: '已检查最后一行', suggestion: '完善验收' }] };
  };
  const result = await analyzeCode({ ...codeInput(files), memory }, createModel(caller));
  assert.ok(memoryReads > 1);
  assert.ok(batchCalls > 1);
  assert.equal(result.batchCount, batchCalls);
  assert.equal(synthesisCalls, 1);
  assert.equal(result.findings[0].lineStart, 11001);
  for (const file of files) assert.equal(read.get(file.path)!.map(part => part.content).join(''), file.content);
});

test('分段不丢失长单行、换行和 Unicode 字符', () => {
  const original = `${'中文😀'.repeat(2000)}\n${'x\n'.repeat(10000)}TAIL`;
  const parts = splitText(original, 501);
  assert.equal(parts.map(part => part.content).join(''), original);
  for (const part of parts) {
    assert.equal(part.startLine, original.slice(0, part.startOffset).split('\n').length);
    assert.ok(!/^[\uDC00-\uDFFF]/.test(part.content));
  }
});

test('阅读笔记过多时逐层合并，每次请求保持在预算内', async () => {
  let calls = 0;
  const caller: ModelCaller = async ({ task, system, user }) => {
    bounded(system, user);
    calls++;
    return { notes: '详细阅读笔记'.repeat(1000) };
  };
  const notes = await summarizeContext(['所有来源'.repeat(300000)], '保留完整实验要求', createModel(caller), 12000);
  assert.ok(calls > 2);
  assert.ok(notes.length <= 12000);
});

test('问答和修订超限时分批读取早期选择，保留原值、冲突和指定追问', async () => {
  const firstQuestion = '我选 groceries.csv，字段为 order_id 和 item。';
  const newerChoice = '我选 transactions.tsv。';
  const reply = {
    id: 'older-question', createdAt: '2026-01-01', question: firstQuestion,
    result: { answer: `${'实现说明'.repeat(20000)}旧答复尾部的分组约束` },
  };
  const input = {
    plan, environment: 'Python', question: '如何调整输入文件？', evidence: ['手册要求按 UTF-8 读取输入。'], replyTo: reply,
    memory: {
      ...emptyMemory,
      messages: [reply, { id: 'other-question', createdAt: '2026-01-02', question: newerChoice, result: { answer: '请核对实际字段。' } }],
    },
  };
  const sent: string[] = [];
  const seen = new Set<string>();
  let badExcerpt = false;
  const model = createModel(async ({ task, system, user }) => {
    bounded(system, user);
    sent.push(task);
    const request = JSON.parse(user);
    if (task === 'readContext') {
      assert.equal(request.replyToId, reply.id);
      assert.ok(request.query.includes(firstQuestion));
      const wanted = [firstQuestion, newerChoice, '旧答复尾部的分组约束'];
      const excerpts = request.documents.flatMap(({ index, text }: { index: number; text: string }) => wanted
        .filter(quote => text.includes(quote)).map(quote => {
          seen.add(quote);
          return { index, quote: badExcerpt ? '伪造的选择' : quote };
        }));
      return { excerpts };
    }
    assert.equal(request.question, input.question);
    assert.deepEqual(request.evidence, input.evidence);
    assert.deepEqual(request.plan, plan);
    assert.deepEqual(request.replyTo, { id: reply.id, question: firstQuestion, createdAt: reply.createdAt });
    assert.deepEqual(request.memoryExcerpts.map((excerpt: { kind: string; id: string; text: string }) => [excerpt.kind, excerpt.id, excerpt.text]), [
      ['studentQuestion', reply.id, firstQuestion],
      ['assistantAnswer', reply.id, '旧答复尾部的分组约束'],
      ['studentQuestion', 'other-question', newerChoice],
    ]);
    if (task === 'proposeRevision') return { rationale: '调整文件编码', plan };
    return { answer: '使用 UTF-8。' };
  });
  assert.equal((await answerQuestion(input, model)).answer, '使用 UTF-8。');
  assert.equal((await proposeRevision(input, model)).plan.steps[0].id, plan.steps[0].id);
  assert.equal(seen.size, 3);
  assert.deepEqual(sent.filter(task => task !== 'readContext'), ['answerQuestion', 'proposeRevision']);
  assert.ok(sent.filter(task => task === 'readContext').length >= 4);
  badExcerpt = true;
  await assert.rejects(answerQuestion(input, model), { status: 503, message: /摘录无法核实/ });
});

test('问答为过长方案生成笔记，修订需要完整方案时明确报错', async () => {
  const longPlan = { ...plan, steps: [{ ...plan.steps[0], instruction: `${'执行步骤'.repeat(20000)}保留结尾验收` }] };
  const input = { plan: longPlan, environment: '', question: '最后如何验收？', evidence: ['结束前核对保存结果'], memory: emptyMemory };
  const parts: string[] = [];
  const sent: string[] = [];
  const model = createModel(async ({ task, system, user }) => {
    bounded(system, user);
    sent.push(task);
    const request = JSON.parse(user);
    if (task === 'readContext') {
      const batch = request.documents.map((part: { content: string }) => part.content).join('');
      parts.push(batch);
      return { notes: batch.includes('保留结尾验收') ? '保留结尾验收' : '保留执行步骤' };
    }
    assert.ok(request.planNotes.includes('保留结尾验收'));
    assert.deepEqual(request.evidence, input.evidence);
    return { answer: '核对保存结果。' };
  });
  await answerQuestion(input, model);
  assert.equal(parts.join(''), JSON.stringify(longPlan));
  assert.deepEqual(sent, ['readContext', 'readContext', 'answerQuestion']);
  await assert.rejects(proposeRevision(input, model), { status: 400, message: /完整方案.*超出/ });
  assert.ok(!sent.includes('proposeRevision'));
});

test('模型入口检查 JSON 转义后的预算和结构化输出', async () => {
  const system = '系统提示';
  const schema = z.object({ answer: z.string() });
  let calls = 0;
  const invalid = createModel(async ({ system, user }) => {
    bounded(system, user);
    calls++;
    return { answer: 42 };
  });
  const suffixLength = MODEL_INPUT_CHARS - system.length - JSON.stringify({ text: '\n' }).length;
  const text = `\n${'x'.repeat(suffixLength)}`;
  await assert.rejects(invalid('answerQuestion', system, { text }, schema), { status: 503 });
  await assert.rejects(invalid('answerQuestion', system, { text: `${text}x` }, schema), { status: 400 });
  assert.equal(calls, 1);
});
