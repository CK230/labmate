import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const project = resolve(root, '../..');
const testB = join(project, 'TEST/TEST B');
const sourceRun = '20261207';
const runId = process.argv[2];
assert.match(runId ?? '', /^[0-9]{8}(?:-[a-z0-9]+)?$/, '请输入独立运行编号，例如 20261207-question');
process.chdir(project);

const runDir = join(root, '运行记录', runId);
const dataDir = await mkdtemp(join(tmpdir(), 'labmate-test-c-'));
await symlink(join(project, 'data/models'), join(dataDir, 'models'), 'dir');
process.env.LABMATE_DATA_DIR = dataDir;

const readJSON = async path => JSON.parse(await readFile(path, 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hashJSON = value => sha(JSON.stringify(value));
const save = async (name, value) => {
  const target = join(runDir, name);
  const tmp = target + '.tmp';
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
  await rename(tmp, target);
};

const questionsPath = join(root, '题库.json');
const questions = await readJSON(questionsPath);
const samples = (await readJSON(join(testB, '样本/清单.json'))).filter(sample => sample.group === 'formal');
assert.equal(new Set(questions.map(q => q.question)).size, questions.length);
assert.equal(new Set(questions.map(q => q.id)).size, questions.length);
assert.equal(questions.length, 2 * samples.length);
assert(questions.every(q => /^[A-Z]{2}[0-9]{2}-[AB]$/.test(q.id) && q.checks.length === 3));
assert(samples.every(sample => questions.filter(q => q.id.startsWith(sample.id + '-')).length === 2));

const { createApp } = await import('../../src/server/app.ts');
const { config } = await import('../../src/server/config.ts');
const { db, transaction } = await import('../../src/server/db.ts');
const { callDeepSeek } = await import('../../src/server/deepseek.ts');
const { EMBEDDING_VERSION } = await import('../../src/server/embedding.ts');
const { getAssistanceMemory, getExperimentRecords } = await import('../../src/server/experiment-memory.ts');
const { getMessages, insertExperiment } = await import('../../src/server/experiment-store.ts');
const { createModel } = await import('../../src/server/model.ts');
const { answerQuestion } = await import('../../src/server/model-tasks.ts');
assert(config.apiKey, '项目未配置 DeepSeek API 密钥');

await mkdir(dirname(runDir), { recursive: true });
await mkdir(runDir);
const redacted = error => String(error instanceof Error ? error.message : error).split(config.apiKey).join('[REDACTED]');
const states = new Map(questions.map(q => [q.question, { rag: [], noRag: [] }]));

function trackedCaller(group) {
  return async ({ task, system, user }) => {
    assert.equal(task, 'answerQuestion', '测试题应在一次模型请求内完成，避免分批读取改变输入');
    const parsed = JSON.parse(user);
    const { evidence, courseEvidence, ...shared } = parsed;
    assert(Array.isArray(evidence));
    assert.equal(courseEvidence, undefined, '两组均不连接额外课程知识库');
    assert(group === 'rag' ? evidence.length > 0 : evidence.length === 0, '检索分组输入与设计不一致');
    const attempts = states.get(parsed.question)?.[group];
    assert(attempts, '收到题库外的模型请求');
    const row = { systemSha256: sha(system), sharedInputSha256: hashJSON(shared), evidence, userChars: user.length };
    attempts.push(row);
    const start = performance.now();
    try {
      const result = await callDeepSeek({ task, system, user });
      row.modelReturned = true;
      return result;
    } catch (error) {
      row.error = redacted(error);
      throw error;
    } finally {
      row.modelElapsedMs = Math.round(performance.now() - start);
    }
  };
}

const app = await createApp({ caller: trackedCaller('rag') });
const baseline = createModel(trackedCaller('noRag'));

try {
  const inputs = new Map();
  for (const sample of samples) {
    const file = await readFile(join(testB, '实验手册', sample.manual));
    assert.equal(sha(file), sample.manualSha256, sample.id + ' 手册校验失败');
    const archivePath = join(testB, '运行记录', sourceRun, sample.id, 'api.json');
    const archive = await readJSON(archivePath);
    const created = archive.creation.find(attempt => attempt.status === 200 && attempt.response.currentVersion === 1)?.response;
    assert(created?.plan && created.manualName === sample.manual, sample.id + ' 的历史初版缺失');
    const boundary = 'labmate-test-c-' + randomBytes(12).toString('hex');
    const mime = sample.manual.endsWith('.pdf')
      ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${sample.manual}"\r\nContent-Type: ${mime}\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upload = await app.inject({
      method: 'POST', url: '/api/manuals', payload: body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    assert.equal(upload.statusCode, 200, redacted(upload.body));
    inputs.set(sample.id, {
      id: sample.id, domain: sample.domain, manual: sample.manual, manualSha256: sample.manualSha256,
      archivePath: archivePath.slice(project.length + 1), planSha256: hashJSON(created.plan),
      title: created.title, environment: created.environment, plan: created.plan, manualId: upload.json().id,
    });
    console.log('Indexed', sample.id, upload.json().chunks, 'chunks');
  }
  await save('运行环境.json', {
    runId, startedAt: new Date().toISOString(), node: process.version, platform: process.platform, model: config.model,
    embedding: EMBEDDING_VERSION, commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    questionsSha256: sha(await readFile(questionsPath)), sourceRun, questions: questions.length,
    samples: [...inputs.values()].map(({ manualId, ...details }) => details),
  });

  async function sendWithRetry(send) {
    const attempts = [];
    for (let i = 0; i < 2; i++) {
      const start = performance.now();
      const record = await send();
      attempts.push({ ...record, elapsedMs: Math.round(performance.now() - start) });
      if (record.status !== 503) break;
    }
    return attempts;
  }

  async function runPair(q, index) {
    const input = inputs.get(q.id.split('-')[0]);
    const { manualId, title, environment, plan, domain } = input;
    const experimentId = transaction(() => insertExperiment({ manualId, title, environment, courseIds: [] }, plan));
    const memory = getAssistanceMemory(getExperimentRecords(experimentId, plan));
    assert.equal(memory.messages.length, 0);
    const payload = { kind: 'question', question: q.question };
    const sends = {
      rag: () => sendWithRetry(async () => {
        const response = await app.inject({ method: 'POST', url: `/api/experiments/${experimentId}/messages`, payload });
        const body = response.json();
        return response.statusCode === 200 ? { status: response.statusCode, answer: body.answer } :
          { status: response.statusCode, error: redacted(body.error ?? response.body) };
      }),
      noRag: () => sendWithRetry(async () => {
        try {
          const result = await answerQuestion({ question: q.question, environment, plan, memory, evidence: [] }, baseline);
          return { status: 200, answer: result.answer };
        } catch (error) {
          return { status: error?.status ?? 0, error: redacted(error) };
        }
      }),
    };

    const order = index % 2 === 0 ? ['rag', 'noRag'] : ['noRag', 'rag'];
    const result = {};
    for (const group of order) result[group] = await sends[group]();
    const requests = states.get(q.question);
    if (requests.rag.length && requests.noRag.length) {
      const sharedHashes = new Set([...requests.rag, ...requests.noRag].map(row => row.sharedInputSha256));
      const promptHashes = new Set([...requests.rag, ...requests.noRag].map(row => row.systemSha256));
      assert.equal(sharedHashes.size, 1, q.id + ' 共享输入不相同');
      assert.equal(promptHashes.size, 1, q.id + ' 系统指令不相同');
    }
    const saved = getMessages(experimentId);
    const ragResponse = result.rag.at(-1);
    assert.equal(saved.length, Number(ragResponse.status === 200));
    if (saved.length) assert.equal(saved[0].result.answer, ragResponse.answer);
    await save(q.id + '.json', { id: q.id, type: q.type, domain, payload, order, result, requests });
    console.log(q.id, 'RAG', ragResponse.status, 'baseline', result.noRag.at(-1).status);
  }

  let cursor = 0;
  const failures = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (cursor < questions.length) {
      const index = cursor++;
      try {
        await runPair(questions[index], index);
      } catch (error) {
        failures.push({ id: questions[index].id, error: redacted(error) });
      }
    }
  }));
  await save('运行状态.json', { completedAt: new Date().toISOString(), failures });
  if (failures.length) {
    console.error(failures);
    process.exitCode = 1;
  }
} finally {
  await app.close();
  db.close();
}
