import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ModelCaller } from '../src/server/model.ts';

const testDir = mkdtempSync(join(tmpdir(), 'labmate-code-test-'));
process.env.LABMATE_DATA_DIR = testDir;
const { scanWorkspace, packWorkspace, listDirectories, LIMITS } = await import('../src/server/workspace.ts');
const { createApp } = await import('../src/server/app.ts');
const { db } = await import('../src/server/db.ts');

const workspace = mkdtempSync(join(tmpdir(), 'labmate-workspace-'));
mkdirSync(join(workspace, 'src'), { recursive: true });
mkdirSync(join(workspace, 'node_modules', 'pkg'), { recursive: true });
mkdirSync(join(workspace, '.git'), { recursive: true });
writeFileSync(join(workspace, 'src', 'main.py'), 'import sys\n\nprint("hello")\n');
writeFileSync(join(workspace, 'src', 'utils.py'), 'def add(a, b):\n    return a + b\n');
writeFileSync(join(workspace, 'package.json'), '{"name":"demo"}\n');
writeFileSync(join(workspace, 'README.md'), '# demo\n');
writeFileSync(join(workspace, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
writeFileSync(join(workspace, '.git', 'config'), '[core]\n');
writeFileSync(join(workspace, 'src', 'binary.py'), Buffer.from([0, 1, 2, 3, 4]));
writeFileSync(join(workspace, 'src', 'huge.py'), 'x'.repeat(LIMITS.maxFileBytes + 1));
writeFileSync(join(workspace, 'src', 'notes.txt'), 'not code\n');
const cleanupDirs = [testDir, workspace];

const fixture = (name: string) => readFileSync(join(process.cwd(), 'tests/fixtures', name));
const fakeEmbed = async (text: string) => new Float32Array([text.length % 17 + 1, [...text].filter(char => /[\u4e00-\u9fff]/.test(char)).length + 1, 1]);
const fakeModel: ModelCaller = async ({ task }) => {
  if (task === 'generatePlan') {
    return {
      goal: '读取文件并统计行数', prerequisites: ['Python'],
      steps: [{ id: 'step-1', title: '编写程序', instruction: '读取 input.txt 并统计行数', check: '输出正确的行数' }],
      acceptanceCriteria: ['输出正确的行数'], pitfalls: [],
    };
  }
  if (task === 'analyzeCode') {
    return {
      answer: '程序找不到文件，是因为代码使用了相对路径，而运行目录下没有 input.txt。',
      summary: '发现一个路径处理问题。',
      findings: [
        { file: 'src/main.py', lineStart: 2, lineEnd: 1, severity: '中', category: '逻辑错误', title: '输入路径未处理', detail: '直接使用了相对路径。', suggestion: '使用 pathlib 并检查文件是否存在。' },
        { file: 'src/not-included.py', lineStart: 1, lineEnd: 1, severity: '高', category: '语法错误', title: '不应出现', detail: '该文件未被纳入分析。', suggestion: '忽略。' },
      ],
      planAlignment: '与步骤 1 的实现目标一致。',
      nextActions: ['改用绝对路径'],
      inference: '',
    };
  }
  if (task === 'summarizeExperiment') {
    return { summary: '完成了部分步骤，并做了静态代码分析。', strengths: ['记录了代码分析'], weaknesses: ['需要检查路径'], suggestions: ['复查输入文件处理'] };
  }
  return { answer: '请检查文件路径。', suggestedActions: ['确认 input.txt 位于当前目录'], inference: '路径问题需根据你的本机环境确认。' };
};

test('扫描工作区只返回代码和清单文件，并过滤忽略目录', async () => {
  const scan = await scanWorkspace(workspace);
  assert.ok(scan.files.some(file => file.path === 'src/main.py'));
  assert.ok(scan.files.some(file => file.path === 'src/utils.py'));
  assert.ok(scan.files.some(file => file.path === 'package.json'));
  assert.ok(scan.files.some(file => file.path === 'src/huge.py'));
  assert.ok(scan.files.some(file => file.path === 'src/binary.py'));
  assert.ok(!scan.files.some(file => file.path.includes('node_modules')));
  assert.ok(!scan.files.some(file => file.path === 'README.md'));
  assert.ok(!scan.files.some(file => file.path === 'src/notes.txt'));
  assert.equal(scan.totalFiles, scan.files.length);
  assert.equal(scan.truncated, false);

  await assert.rejects(() => scanWorkspace('relative/path'), /绝对路径/);
  await assert.rejects(() => scanWorkspace(join(workspace, 'missing')), /无效或不可访问/);
  await assert.rejects(() => scanWorkspace(join(workspace, 'src', 'main.py')), /不是文件夹/);
});

test('打包时完整保留长文件，明确列出无法读取或超出总量的文件', async () => {
  const packed = await packWorkspace(workspace, ['src/main.py', 'src/binary.py', 'src/huge.py', '../escape.py', 'missing.py']);
  assert.deepEqual(packed.files.map(file => file.path), ['src/main.py']);
  const reasons = packed.omitted.map(item => item.reason);
  assert.ok(reasons.includes('二进制文件'));
  assert.ok(reasons.includes('文件过大'));
  assert.ok(reasons.includes('路径无效'));
  assert.ok(reasons.includes('文件不存在或不可读取'));

  const longCode = `${'print("实验代码")\n'.repeat(25000)}# 文件末尾的验收逻辑\n`;
  writeFileSync(join(workspace, 'src', 'long.py'), longCode);
  const complete = await packWorkspace(workspace, ['src/long.py']);
  assert.equal(complete.files[0].truncated, false);
  assert.equal(complete.files[0].content, longCode);

  const budget = await packWorkspace(workspace, ['src/main.py', 'src/utils.py'], { ...LIMITS, maxTotalChars: 50 });
  assert.equal(budget.files.length, 1);
  assert.equal(budget.files[0].content, readFileSync(join(workspace, 'src/main.py'), 'utf8'));
  assert.ok(budget.omitted.some(item => item.reason.includes('完整读取总量上限')));
});

test('超过 60 个所选文件仍全部读取，文件数量限制与扫描范围一致', async () => {
  const manyFiles = mkdtempSync(join(tmpdir(), 'labmate-many-files-'));
  cleanupDirs.push(manyFiles);
  const selected = Array.from({ length: 120 }, (_, index) => `file-${index}.py`);
  selected.forEach(path => writeFileSync(join(manyFiles, path), `# ${path}\nprint("complete")\n`));
  const packed = await packWorkspace(manyFiles, selected);
  assert.equal(packed.files.length, selected.length);
  assert.equal(packed.omitted.length, 0);
  assert.ok(packed.files.every(file => !file.truncated));
});

test('目录浏览隐藏依赖、构建和隐藏目录', async () => {
  const scan = await scanWorkspace(workspace);
  const listing = await listDirectories(workspace);
  assert.equal(listing.path, scan.root);
  assert.equal(listing.parent, dirname(scan.root));
  assert.ok(listing.directories.some(directory => directory.name === 'src'));
  assert.ok(!listing.directories.some(directory => directory.name === 'node_modules'));
  assert.ok(!listing.directories.some(directory => directory.name === '.git'));
});

test('代码分析可持久化、过滤无效文件，并进入实验总结', async () => {
  const app = await createApp({ caller: fakeModel, embedder: fakeEmbed });
  const boundary = 'labmate-code-test-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="manual.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),
    fixture('manual.docx'), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upload = await app.inject({ method: 'POST', url: '/api/manuals', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
  assert.equal(upload.statusCode, 200, upload.body);
  const create = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId: upload.json().id, title: '代码分析实验', environment: 'macOS, Python 3.11' } });
  assert.equal(create.statusCode, 200, create.body);
  const experimentId = create.json().id;
  const step = create.json().plan.steps[0];

  const directories = await app.inject({ method: 'GET', url: `/api/fs/directories?path=${encodeURIComponent(workspace)}` });
  assert.equal(directories.statusCode, 200, directories.body);
  assert.ok(directories.json().directories.some((directory: { name: string }) => directory.name === 'src'));

  const scan = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/workspace/scan`, payload: { path: workspace } });
  assert.equal(scan.statusCode, 200, scan.body);
  assert.ok(scan.json().files.some((file: { path: string }) => file.path === 'src/main.py'));
  assert.equal(scan.json().root, (await scanWorkspace(workspace)).root);

  const emptyDir = mkdtempSync(join(tmpdir(), 'labmate-empty-'));
  cleanupDirs.push(emptyDir);
  const emptyScan = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/workspace/scan`, payload: { path: emptyDir } });
  assert.equal(emptyScan.statusCode, 400);

  const analyze = await app.inject({
    method: 'POST', url: `/api/experiments/${experimentId}/code-analyses`,
    payload: { path: workspace, question: '为什么程序找不到文件？', errorLog: 'FileNotFoundError: input.txt', files: ['src/main.py', 'src/binary.py', 'src/huge.py'] },
  });
  assert.equal(analyze.statusCode, 200, analyze.body);
  const analysis = analyze.json();
  assert.deepEqual(analysis.files.included.map((file: { path: string }) => file.path), ['src/main.py']);
  assert.equal(analysis.files.batchCount, 1);
  assert.ok(analysis.files.omitted.some((item: { reason: string }) => item.reason === '二进制文件'));
  assert.ok(analysis.files.omitted.some((item: { reason: string }) => item.reason === '文件过大'));
  assert.equal(analysis.result.answer, '程序找不到文件，是因为代码使用了相对路径，而运行目录下没有 input.txt。');
  assert.equal('nextActions' in analysis.result, false);
  assert.equal('inference' in analysis.result, false);
  assert.equal(analysis.result.findings.length, 1);
  assert.equal(analysis.result.findings[0].file, 'src/main.py');
  assert.deepEqual([analysis.result.findings[0].lineStart, analysis.result.findings[0].lineEnd], [1, 2]);

  const reopened = await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` });
  assert.equal(reopened.json().codeAnalyses[0].files.batchCount, 1);
  assert.equal(reopened.json().codeAnalyses.length, 1);
  assert.equal(reopened.json().codeAnalyses[0].question, '为什么程序找不到文件？');
  assert.equal(reopened.json().codeAnalyses[0].result.answer, '程序找不到文件，是因为代码使用了相对路径，而运行目录下没有 input.txt。');
  assert.equal('sources' in reopened.json().codeAnalyses[0].result, false);
  assert.equal('nextActions' in reopened.json().codeAnalyses[0].result, false);
  assert.equal('inference' in reopened.json().codeAnalyses[0].result, false);
  assert.equal(reopened.json().messages.length, 0);

  await app.inject({ method: 'PATCH', url: `/api/experiments/${experimentId}/steps/${step.id}`, payload: { done: true, note: '完成' } });
  const finish = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/finish` });
  assert.equal(finish.statusCode, 200, finish.body);
  assert.equal(finish.json().completed, 1);
  assert.equal(finish.json().total, 1);
  assert.equal(finish.json().codeAnalyses.length, 1);
  assert.equal(finish.json().codeAnalyses[0].findingCount, 1);
  assert.equal(finish.json().codeIssueCounts['逻辑错误'], 1);
  assert.equal(finish.json().codeIssueCounts['语法错误'], 0);

  db.prepare('INSERT INTO messages(id, experiment_id, kind, question, code, error_log, answer_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'legacy-debug-message', experimentId, 'debug', '旧的排错问题', 'old code', 'old log',
    JSON.stringify({ answer: '旧的排错回答', suggestedActions: [], referenceChunkIds: [], inference: '', errorCategory: '环境问题', sources: [] }),
    new Date().toISOString(),
  );
  const legacy = (await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` })).json().messages.find((message: { id: string }) => message.id === 'legacy-debug-message');
  assert.equal(legacy.question, '旧的排错问题');
  assert.equal(legacy.result.answer, '旧的排错回答');
  assert.deepEqual(legacy.result, { answer: '旧的排错回答' });
  assert.equal('errorCategory' in legacy.result, false);
  assert.equal('referenceChunkIds' in legacy.result, false);
  assert.equal('sources' in legacy.result, false);
  assert.equal('kind' in legacy, false);
  assert.equal('code' in legacy, false);
  assert.equal('errorLog' in legacy, false);

  const afterFinish = await app.inject({
    method: 'POST', url: `/api/experiments/${experimentId}/code-analyses`,
    payload: { path: workspace, question: '结束后还能分析吗？', files: ['src/main.py'] },
  });
  assert.equal(afterFinish.statusCode, 400);

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/experiments/${experimentId}` })).statusCode, 200);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM code_analyses WHERE experiment_id = ?').get(experimentId) as { count: number }).count, 0);
  assert.equal((await app.inject({ method: 'GET', url: '/api/manuals' })).json().length, 0);
  await app.close();
});

test('接口分批读取所选长文件并保存范围，任意批次失败不保存半份分析', async () => {
  const sources = [
    { path: 'src/api-long.py', content: `${'print("完整代码")\n'.repeat(9000)}# FIRST_FILE_TAIL\n` },
    { path: 'src/api-late.py', content: `${'print("后续文件")\n'.repeat(9000)}# SECOND_FILE_TAIL\n` },
  ];
  sources.forEach(file => writeFileSync(join(workspace, file.path), file.content));
  const read = new Map<string, string[]>();
  const caller: ModelCaller = async request => {
    const { task, user } = request;
    if (task === 'analyzeCode') {
      const input = JSON.parse(user);
      if (input.mode === 'read') {
        for (const file of input.workspace.files) read.set(file.path, [...(read.get(file.path) || []), file.content]);
      }
    }
    return fakeModel(request);
  };
  const app = await createApp({ caller, embedder: fakeEmbed });
  const boundary = 'labmate-full-code-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="manual.docx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),
    fixture('manual.docx'), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upload = await app.inject({ method: 'POST', url: '/api/manuals', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
  assert.equal(upload.statusCode, 200, upload.body);
  const created = await app.inject({ method: 'POST', url: '/api/experiments', payload: { manualId: upload.json().id, title: '完整代码阅读', environment: 'Python' } });
  assert.equal(created.statusCode, 200, created.body);
  const experimentId = created.json().id;
  const url = `/api/experiments/${experimentId}/code-analyses`;
  const request = { path: workspace, question: '检查所有代码和末尾逻辑', files: sources.map(file => file.path) };
  const stale = await app.inject({ method: 'POST', url, payload: { ...request, files: [...request.files, 'src/deleted.py'] } });
  assert.equal(stale.statusCode, 400);
  const response = await app.inject({ method: 'POST', url, payload: request });
  assert.equal(response.statusCode, 200, response.body);
  const files = response.json().files;
  assert.ok(files.batchCount > 1);
  assert.equal(files.omitted.length, 0);
  assert.ok(files.included.every((file: { truncated: boolean }) => !file.truncated));
  for (const file of sources) assert.equal(read.get(file.path)?.join(''), file.content);
  const saved = (await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` })).json();
  assert.deepEqual(saved.codeAnalyses[0].files, files);

  let attempts = 0;
  const failingApp = await createApp({ embedder: fakeEmbed, caller: async request => {
    const { task } = request;
    if (task === 'analyzeCode' && ++attempts === 2) throw new Error('DeepSeek 分批阅读失败');
    return fakeModel(request);
  } });
  const failed = await failingApp.inject({ method: 'POST', url, payload: request });
  assert.equal(failed.statusCode, 503, failed.body);
  assert.equal(attempts, 2);
  const afterFailure = (await app.inject({ method: 'GET', url: `/api/experiments/${experimentId}` })).json();
  assert.equal(afterFailure.codeAnalyses.length, 1);
  await failingApp.close();
  await app.close();
});

process.on('exit', () => {
  db.close();
  for (const dir of cleanupDirs) rmSync(dir, { recursive: true, force: true });
});
