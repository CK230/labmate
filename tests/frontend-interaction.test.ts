import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createFromDraft, importCourseDocument } from '../src/client/creation.ts';
import { CourseReferences, RichText } from '../src/client/ui.tsx';
import PlanView from '../src/client/PlanView.tsx';
import type { Experiment } from '../src/client/types.ts';

test('一键新建在上传成功后保留手册 ID，生成失败重试不重复上传', async () => {
  const file = new File(['manual content'], '实验手册.pdf', { type: 'application/pdf' });
  const draft = { file, manualId: '', title: '我的实验', environment: 'Python', courseIds: ['networks', 'os'] };
  let uploads = 0, generations = 0;
  const stages: string[] = [];
  const result = { id: 'experiment' } as Experiment;
  const services = {
    upload: async (received: File) => { uploads++; assert.equal(received, file); return { id: 'uploaded-manual' }; },
    generate: async (input: { manualId: string; title: string; environment: string }) => {
      generations++;
      assert.deepEqual(input, { manualId: 'uploaded-manual', title: '我的实验', environment: 'Python', courseIds: ['networks', 'os'] });
      assert.equal(draft.manualId, 'uploaded-manual');
      if (generations === 1) throw new Error('生成暂时失败');
      return result;
    },
  };
  const events = { onUploaded: (id: string) => { draft.manualId = id; }, onStage: (label: string) => { stages.push(label); } };
  await assert.rejects(() => createFromDraft(draft, events, services), /生成暂时失败/);
  assert.equal(await createFromDraft(draft, events, services), result);
  assert.equal(uploads, 1);
  assert.equal(generations, 2);
  assert.equal(stages.filter(stage => stage.includes('导入')).length, 1);
});

test('使用已有手册跳过上传，没有资料时不发起生成请求', async () => {
  let generations = 0;
  const services = { upload: async () => { throw new Error('不应上传'); }, generate: async (input: { courseIds?: string[] }) => {
    generations++;
    assert.equal('courseIds' in input, false);
    return { id: 'experiment' } as Experiment;
  } };
  const events = { onUploaded: () => { throw new Error('不应上传'); }, onStage: () => {} };
  await createFromDraft({ file: null, manualId: 'saved', title: '实验', environment: '', courseIds: [] }, events, services);
  await assert.rejects(() => createFromDraft({ file: null, manualId: '', title: '', environment: '' }, events, services), /选择一份实验手册/);
  assert.equal(generations, 1);
});

test('课程导入以 multipart 文件请求指定新课程名称或已有课程 ID', async t => {
  const file = new File(['# 操作系统\n进程与线程'], '系统知识.markdown');
  const forms: FormData[] = [];
  const result = { course: { id: 'os', name: '操作系统', builtIn: true, documentCount: 1 }, document: { id: 'doc', name: file.name, chunks: 1 } };
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/api/courses/import');
    assert.equal(options.method, 'POST');
    assert.ok(options.body instanceof FormData);
    forms.push(options.body);
    return Response.json(result);
  });
  assert.deepEqual(await importCourseDocument(file, { name: ' 操作系统 ' }), result);
  assert.deepEqual(await importCourseDocument(file, { courseId: 'os' }), result);
  assert.deepEqual(forms.map(form => [...form.keys()]), [['name', 'file'], ['courseId', 'file']]);
  assert.equal(forms[0].get('name'), '操作系统');
  assert.equal(forms[1].get('courseId'), 'os');
  assert.equal((forms[1].get('file') as File).name, file.name);
});

test('课程资料按保存的条目展示标题和来源，正文作为文本渲染', () => {
  assert.equal(renderToStaticMarkup(createElement(CourseReferences)), '');
  const rendered = renderToStaticMarkup(createElement(CourseReferences, { references: [
    { courseId: 'os', courseName: '操作系统', cardId: 'thread', title: '线程', content: '课程正文 <script>alert(1)</script>', source: '线程讲义.md' },
    { courseId: 'networks', courseName: '计算机网络', cardId: 'tcp', title: 'TCP', content: '内置课程内容' },
  ] }));
  assert.match(rendered, /本次检索到的课程资料/);
  assert.match(rendered, /操作系统 · 线程讲义\.md/);
  assert.match(rendered, /计算机网络 · LabMate 内置课程知识/);
  assert.match(rendered, /&lt;script&gt;/);
  assert.doesNotMatch(rendered, /<script>/);
});

test('回答排版保留代码，同时把模型输出的 HTML 和脚本作为文本显示', () => {
  const rendered = renderToStaticMarkup(createElement(RichText, { text: '**实验结果**\n\n- 验证 `input.txt`\n- 记录结果\n\n```python\nprint("<script>alert(1)</script>")\n```\n\n<img src=x onerror=alert(1)>' }));
  assert.ok(rendered.includes('<strong>实验结果</strong>'));
  assert.ok(rendered.includes('<ul>'));
  assert.ok(rendered.includes('<pre>'));
  assert.ok(rendered.includes('&lt;script&gt;'));
  assert.ok(rendered.includes('&lt;img'));
  assert.ok(!rendered.includes('<script>'));
  assert.ok(!rendered.includes('<img'));
});

test('已结束实验只展示保存过的执行记录，不把本地草稿当作已保存内容', () => {
  const experiment = {
    id: 'finished', status: 'finished', currentVersion: 1,
    plan: { goal: '验证实验', prerequisites: [], acceptanceCriteria: [], pitfalls: [], steps: [{ id: 'step-1', title: '检查输出', instruction: '阅读输出文件', check: '结果正确' }] },
    progress: { 'step-1': { done: true, note: '数据库中已保存的记录' } },
  } as Experiment;
  const rendered = renderToStaticMarkup(createElement(PlanView, { experiment, busy: '', notes: { 'step-1': '尚未保存的草稿' }, onNoteChange: () => {}, onSaveStep: () => {}, onAskStep: () => {}, onAskExperiment: () => {} }));
  assert.ok(rendered.includes('数据库中已保存的记录'));
  assert.ok(!rendered.includes('尚未保存的草稿'));
  assert.ok(!rendered.includes('<textarea'));
});
