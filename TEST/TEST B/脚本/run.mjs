import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = resolve(root, '../..');
const [group, runId] = process.argv.slice(2);
if (!['pilot', 'formal'].includes(group) || !/^[a-zA-Z0-9_-]{1,40}$/.test(runId ?? '')) {
  throw new Error('从项目目录运行：node --import tsx "TEST/TEST B/脚本/run.mjs" pilot <运行编号>');
}
if (resolve(process.cwd()) !== project) throw new Error('请从项目根目录执行');
const runDir = join(root, '运行记录', runId);
const read = async (path, fallback) => {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
};
const save = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, path);
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const successful = call => call?.status >= 200 && call.status < 300;
const lockFile = join(root, '样本锁定.json');
const frozen = await read(lockFile);
for (const [relative, expected] of Object.entries(frozen.sha256)) {
  if (hash(await readFile(join(root, relative))) !== expected) throw new Error('样本锁定后文件有变更：' + relative);
}
const allRows = await read(join(root, '样本', '清单.json'));
const rows = allRows.filter(item => item.group === group);
const caseFile = id => join(runDir, id, 'api.json');
if (group === 'formal') {
  for (const pilot of allRows.filter(item => item.group === 'pilot')) {
    const record = await read(caseFile(pilot.id), {});
    if (!record.analysis) throw new Error('试运行尚未取得有效分析：' + pilot.id);
    const review = await read(join(runDir, pilot.id, 'review.json'), {});
    if (review.analysisId !== record.analysis.id || review.verdict !== '通过') {
      throw new Error('试运行尚未通过修复复测：' + pilot.id);
    }
  }
}
const store = join(tmpdir(), 'labmate-b-' + hash(project + '\n' + runId).slice(0, 16));
await mkdir(store, { recursive: true });
await symlink(join(project, 'data', 'models'), join(store, 'models'), 'dir').catch(error => {
  if (error.code !== 'EEXIST') throw error;
});
process.env.LABMATE_DATA_DIR = store;
const { createApp } = await import('../../../src/server/app.ts');
const { config } = await import('../../../src/server/config.ts');
const metaFile = join(runDir, '运行环境.json');
const metadata = {
  runId, model: config.model, node: process.version, platform: process.platform,
  architecture: process.arch, lockSha256: hash(await readFile(lockFile)),
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
};
const savedMetadata = await read(metaFile, null);
if (savedMetadata && Object.entries(metadata).some(([key, value]) => savedMetadata[key] !== value)) {
  throw new Error('运行条件有变更，请使用新运行编号');
}
if (!savedMetadata) await save(metaFile, { ...metadata, startedAt: new Date().toISOString() });
const app = await createApp();

async function request(method, url, payload, upload) {
  const start = Date.now();
  const record = { method, url, at: new Date(start).toISOString() };
  try {
    const response = await app.inject({ method, url, payload, ...upload?.options });
    record.status = response.statusCode;
    const sanitized = config.apiKey ? response.body.replaceAll(config.apiKey, '[已省略]') : response.body;
    try { record.response = JSON.parse(sanitized); }
    catch { record.response = { error: sanitized }; }
  } catch (error) {
    record.status = 0;
    record.response = { error: String(error) };
  }
  record.request = upload?.request ?? payload;
  record.elapsedMs = Date.now() - start;
  return record;
}

function transient(call) {
  return call.status === 0 || /fetch failed|network|timeout|timed out|aborted|请求失败 \((429|5\d\d)\)/i.test(call.response?.error ?? '');
}

const manualIds = new Map();
async function importManual(row) {
  if (!manualIds.has(row.manual)) manualIds.set(row.manual, (async () => {
    const existing = await request('GET', '/api/manuals');
    const saved = successful(existing) && existing.response.find(item => item.name === row.manual);
    if (saved) return { manualId: saved.id, lookup: existing };
    const file = await readFile(join(root, '实验手册', row.manual));
    const boundary = 'labmate-' + randomUUID();
    const mime = row.manual.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const head = '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + row.manual + '"\r\nContent-Type: ' + mime + '\r\n\r\n';
    const body = Buffer.concat([Buffer.from(head), file, Buffer.from('\r\n--' + boundary + '--\r\n')]);
    const upload = await request('POST', '/api/manuals', body, {
      options: { headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } },
      request: { file: row.manual, bytes: file.length, sha256: hash(file), mime },
    });
    return { upload, manualId: successful(upload) ? upload.response.id : null };
  })());
  return manualIds.get(row.manual);
}

async function measuredCall(state, key, persist, call, recover) {
  const attempts = state[key] ??= [];
  let last = attempts.at(-1);
  if (successful(last)) return last.response;
  if (last && !transient(last)) return null;

  // On resume, look for a persisted result before sending an uncertain call again.
  if (last || state.inFlight === key) {
    const result = await recover();
    (state.recoveries ??= []).push(result.record);
    await persist();
    if (result.value) return result.value;
    if (!successful(result.record)) return null;
    if (state.inFlight === key && !last) {
      // The previous process may have sent the first call without recording its response.
      last = { status: 0, response: { error: '进程中断，未收到响应' } };
      attempts.push(last);
      await persist();
    }
  }
  if (attempts.length >= 2) return null;

  for (;;) {
    state.inFlight = key;
    await persist();
    last = await call();
    attempts.push(last);
    state.inFlight = null;
    await persist();
    if (successful(last)) return last.response;
    if (!transient(last) || attempts.length >= 2) return null;
    const result = await recover();
    (state.recoveries ??= []).push(result.record);
    await persist();
    if (result.value) return result.value;
    if (!successful(result.record)) return null;
  }
}

async function run(row) {
  const path = caseFile(row.id);
  const title = row.id + ' ' + row.title;
  const state = await read(path, { id: row.id, title, group, domain: row.domain });
  const persist = () => save(path, state);
  if (state.analysis) return;

  try {
    state.manual = state.manual?.manualId ? state.manual : await importManual(row);
    await persist();
    if (!state.manual.manualId) {
      state.stage = '手册导入失败';
      return;
    }
    const runtime = frozen.environment;
    const environment = row.language === 'cpp'
      ? 'macOS，C++17，无窗口算法验收，' + runtime.cpp
      : 'macOS，CPU，Python ' + runtime.python + '，NumPy ' + runtime.numpy + '，PyTorch ' + runtime.torch;
    const setup = { manualId: state.manual.manualId, title, environment, courseIds: [] };
    const experiment = state.experimentId ? { id: state.experimentId } : await measuredCall(
      state, 'creation', persist, () => request('POST', '/api/experiments', setup), async () => {
        const record = await request('GET', '/api/experiments');
        const value = successful(record) ? record.response.find(item => item.title === title && item.manualId === setup.manualId) : null;
        return { record, value };
      },
    );
    if (!experiment) {
      state.stage = '新建实验失败';
      return;
    }
    state.experimentId = experiment.id;
    await persist();
    const url = '/api/experiments/' + experiment.id;
    const workspace = join(root, '样本', row.id, '源码');
    if (!successful(state.scan)) {
      state.scan = await request('POST', url + '/workspace/scan', { path: workspace });
      await persist();
    }
    if (!successful(state.scan)) {
      state.stage = '工作区扫描失败';
      return;
    }
    const selected = state.scan.response.files.map(file => file.path);
    const question = [
      '正在做' + row.title + '。' + row.symptom,
      '请结合所选代码和实验手册找出根因，指出文件与行号，并给出可以直接应用的最小修改。',
      '如果可以确定修改，请在 answer 文本末尾加上 PATCH_JSON= 和一个 JSON 对象。',
      '对象包含 edits 数组；每项指定 file（相对路径）、before（原文件中唯一出现的完整原代码片段，保留缩进）、after（替换后的完整片段）。',
    ].join('\n');
    const errorLog = row.log ? await readFile(join(root, '样本', row.id, '报错.log'), 'utf8') : '';
    const payload = { path: workspace, question, files: selected, errorLog };
    const analysis = await measuredCall(state, 'analysisAttempts', persist,
      () => request('POST', url + '/code-analyses', payload), async () => {
        const record = await request('GET', url);
        const value = successful(record) ? record.response.codeAnalyses?.find(item => item.question === question) : null;
        return { record, value };
      });
    if (!analysis) {
      state.stage = '代码分析失败';
      return;
    }
    const actual = analysis.files.included.map(file => file.path);
    state.completeCoverage = !analysis.files.scanTruncated && !analysis.files.omitted.length
      && selected.length === actual.length && selected.every(file => actual.includes(file));
    state.analysis = analysis;
    state.stage = '已取得分析';
  } finally {
    await persist();
    console.log(row.id, state.stage, state.analysis?.id ?? (
      state.analysisAttempts?.at(-1)?.response?.error ?? state.creation?.at(-1)?.response?.error ?? state.manual?.upload?.response?.error ?? ''
    ));
  }
}

let cursor = 0;
try {
  await Promise.all(Array.from({ length: Math.min(4, rows.length) }, async () => {
    while (cursor < rows.length) {
      const row = rows[cursor++];
      try { await run(row); }
      catch (error) {
        console.error(row.id, error.message);
        process.exitCode = 1;
      }
    }
  }));
  for (const row of rows) if (!(await read(caseFile(row.id), {})).analysis) process.exitCode = 1;
} finally {
  await app.close();
}
