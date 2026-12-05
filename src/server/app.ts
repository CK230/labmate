import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z, ZodError } from 'zod';
import { all, chunksForManual, db, get, id, now, run } from './db.js';
import { config } from './config.js';
import { extractDocument, makeChunks } from './documents.js';
import { embed, rankChunks, vectorBuffer } from './embedding.js';
import { manualAgent, managerAnswer, proposeRevision, reviewAgent } from './agents.js';
import { planSchema, type Plan, type MessageKind } from './schema.js';
import { callDeepSeek, type ModelCaller } from './deepseek.js';

type Services = { caller?: ModelCaller; embedder?: typeof embed };
const parseJson = (value: unknown) => JSON.parse(String(value));
const must = (value: unknown, message: string): Record<string, unknown> => {
  if (!value) throw new Error(message);
  return value as Record<string, unknown>;
};

function loadExperiment(experimentId: string) {
  const experiment = must(get(`SELECT e.*, m.name AS manual_name FROM experiments e JOIN manuals m ON m.id = e.manual_id WHERE e.id = ?`, experimentId), '实验不存在');
  const version = must(get('SELECT * FROM versions WHERE experiment_id = ? AND number = ?', experimentId, Number(experiment.current_version)), '方案版本不存在');
  const plan = planSchema.parse(parseJson(version.plan_json));
  const progressRows = all('SELECT * FROM step_progress WHERE experiment_id = ?', experimentId);
  const progress = Object.fromEntries(progressRows.map(row => [String(row.step_id), { done: Boolean(row.done), note: String(row.note) }]));
  const messages = all('SELECT * FROM messages WHERE experiment_id = ? ORDER BY created_at ASC', experimentId).map(row => ({
    id: row.id, kind: row.kind, question: row.question, code: row.code, errorLog: row.error_log,
    result: parseJson(row.answer_json), createdAt: row.created_at,
  }));
  const versions = all('SELECT number, rationale, created_at, plan_json FROM versions WHERE experiment_id = ? ORDER BY number DESC', experimentId).map(row => ({
    number: row.number, rationale: row.rationale, createdAt: row.created_at, plan: parseJson(row.plan_json),
  }));
  const pending = all("SELECT * FROM revisions WHERE experiment_id = ? AND status = 'pending' ORDER BY created_at DESC", experimentId).map(row => ({
    id: row.id, baseVersion: row.base_version, rationale: row.rationale, plan: parseJson(row.plan_json), createdAt: row.created_at,
  }));
  const report = get('SELECT report_json FROM reports WHERE experiment_id = ?', experimentId);
  const sourceMap = Object.fromEntries(all('SELECT id, locator, content FROM chunks WHERE manual_id = ?', String(experiment.manual_id)).map(row => [String(row.id), { locator: row.locator, content: row.content }]));
  return {
    id: experiment.id, title: experiment.title, manualId: experiment.manual_id, manualName: experiment.manual_name,
    environment: experiment.environment, status: experiment.status, currentVersion: experiment.current_version,
    createdAt: experiment.created_at, updatedAt: experiment.updated_at, plan, progress, messages, versions, pending,
    report: report ? parseJson(report.report_json) : null, sourceMap,
  };
}

export async function createApp(services: Services = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 11 * 1024 * 1024 });
  const caller = services.caller || callDeepSeek;
  const embedder = services.embedder || embed;
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  app.setErrorHandler((error, _req, reply) => {
    const message = error instanceof ZodError ? `数据格式不正确：${error.issues.map(issue => issue.path.join('.')).join(', ')}` : error instanceof Error ? error.message : String(error);
    const status = /不存在/.test(message) ? 404 : /尚未配置|模型|DeepSeek/.test(message) ? 503 : 400;
    reply.code(status).send({ error: message });
  });

  app.get('/api/health', async () => ({ ok: true, deepseekConfigured: Boolean(config.apiKey) }));
  app.get('/api/manuals', async () => all('SELECT id, name, created_at FROM manuals ORDER BY created_at DESC'));
  app.post('/api/manuals', async request => {
    const upload = await request.file();
    if (!upload) throw new Error('请选择 PDF 或 DOCX 手册');
    const fileName = upload.filename;
    if (!/\.(pdf|docx)$/i.test(fileName)) throw new Error('仅支持 PDF 或 DOCX 手册');
    const data = await upload.toBuffer();
    const sections = await extractDocument(fileName, data);
    if (!sections.length || sections.reduce((sum, section) => sum + section.text.length, 0) < 40) throw new Error('手册文字不足，扫描版 PDF 暂不支持');
    const manualId = id();
    const chunks = makeChunks(manualId, sections);
    for (const chunk of chunks) chunk.embedding = vectorBuffer(await embedder(chunk.content));
    db.exec('BEGIN');
    try {
      run('INSERT INTO manuals(id, name, mime, created_at) VALUES (?, ?, ?, ?)', manualId, fileName, fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', now());
      for (const chunk of chunks) run('INSERT INTO chunks(id, manual_id, locator, content, embedding) VALUES (?, ?, ?, ?, ?)', chunk.id, manualId, chunk.locator, chunk.content, chunk.embedding!);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { id: manualId, name: fileName, sections: sections.length, chunks: chunks.length };
  });

  app.get('/api/experiments', async () => all(`SELECT e.id, e.title, e.status, e.updated_at, m.name AS manual_name FROM experiments e JOIN manuals m ON m.id = e.manual_id ORDER BY e.updated_at DESC`));
  app.post('/api/experiments', async request => {
    const input = z.object({ manualId: z.string(), title: z.string().min(1).max(120), environment: z.string().max(3000) }).parse(request.body);
    must(get('SELECT id FROM manuals WHERE id = ?', input.manualId), '手册不存在');
    const chunks = chunksForManual(input.manualId);
    const plan = await manualAgent(chunks, input.environment, caller);
    const experimentId = id(), timestamp = now();
    db.exec('BEGIN');
    try {
      run('INSERT INTO experiments(id, manual_id, title, environment, current_version, status, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)', experimentId, input.manualId, input.title, input.environment, 'active', timestamp, timestamp);
      run('INSERT INTO versions(id, experiment_id, number, plan_json, rationale, created_at) VALUES (?, ?, 1, ?, ?, ?)', id(), experimentId, JSON.stringify(plan), '依据实验手册生成初始方案', timestamp);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return loadExperiment(experimentId);
  });
  app.get<{ Params: { id: string } }>('/api/experiments/:id', async request => loadExperiment(request.params.id));
  app.delete<{ Params: { id: string } }>('/api/experiments/:id', async request => {
    must(get('SELECT id FROM experiments WHERE id = ?', request.params.id), '实验不存在');
    run('DELETE FROM experiments WHERE id = ?', request.params.id);
    return { ok: true };
  });
  app.patch<{ Params: { id: string; stepId: string } }>('/api/experiments/:id/steps/:stepId', async request => {
    const input = z.object({ done: z.boolean(), note: z.string().max(2000).default('') }).parse(request.body);
    const experiment = loadExperiment(request.params.id);
    if (experiment.status !== 'active') throw new Error('已结束的实验不能修改进度');
    if (!experiment.plan.steps.some(step => step.id === request.params.stepId)) throw new Error('步骤不存在');
    run(`INSERT INTO step_progress(experiment_id, step_id, done, note, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(experiment_id, step_id) DO UPDATE SET done=excluded.done, note=excluded.note, updated_at=excluded.updated_at`, request.params.id, request.params.stepId, input.done ? 1 : 0, input.note, now());
    run('UPDATE experiments SET updated_at = ? WHERE id = ?', now(), request.params.id);
    return loadExperiment(request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/experiments/:id/messages', async request => {
    const input = z.object({ kind: z.enum(['question', 'debug', 'revision']), question: z.string().min(1).max(4000), code: z.string().max(20000).default(''), errorLog: z.string().max(20000).default('') }).parse(request.body);
    const experiment = loadExperiment(request.params.id);
    if (experiment.status !== 'active') throw new Error('已结束的实验不能继续提问');
    const allChunks = chunksForManual(experiment.manualId as string);
    const query = [input.question, input.errorLog.slice(0, 1500)].filter(Boolean).join('\n');
    const evidence = rankChunks(await embedder(query, true), allChunks, 5);
    const history = experiment.messages.slice(-12).map(message => ({ kind: message.kind, question: message.question, result: message.result }));
    if (input.kind === 'revision') {
      const proposal = await proposeRevision({ question: input.question, environment: String(experiment.environment), plan: experiment.plan, evidence, allChunks, history }, caller);
      const revisionId = id();
      run('INSERT INTO revisions(id, experiment_id, base_version, plan_json, rationale, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', revisionId, request.params.id, Number(experiment.currentVersion), JSON.stringify(proposal.plan), proposal.rationale, 'pending', now());
      return { revisionId, ...proposal, evidence: evidence.map(({ id, locator, content }) => ({ id, locator, content })) };
    }
    const answer = await managerAnswer({ kind: input.kind as Exclude<MessageKind, 'revision'>, question: input.question, code: input.code, errorLog: input.errorLog, environment: String(experiment.environment), plan: experiment.plan, evidence, history }, caller);
    const sources = evidence.filter(chunk => answer.referenceChunkIds.includes(chunk.id)).map(({ id, locator, content }) => ({ id, locator, content }));
    const result = { ...answer, sources };
    run('INSERT INTO messages(id, experiment_id, kind, question, code, error_log, answer_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id(), request.params.id, input.kind, input.question, input.code, input.errorLog, JSON.stringify(result), now());
    run('UPDATE experiments SET updated_at = ? WHERE id = ?', now(), request.params.id);
    return result;
  });
  app.post<{ Params: { id: string; revisionId: string } }>('/api/experiments/:id/revisions/:revisionId/apply', async request => {
    const experiment = loadExperiment(request.params.id);
    if (experiment.status !== 'active') throw new Error('已结束的实验不能修改方案');
    const revision = must(get('SELECT * FROM revisions WHERE id = ? AND experiment_id = ?', request.params.revisionId, request.params.id), '修订不存在');
    if (revision.status !== 'pending' || Number(revision.base_version) !== Number(experiment.currentVersion)) throw new Error('修订已失效，请重新生成');
    const plan = planSchema.parse(parseJson(revision.plan_json));
    const number = Number(experiment.currentVersion) + 1;
    db.exec('BEGIN');
    try {
      run('INSERT INTO versions(id, experiment_id, number, plan_json, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?)', id(), request.params.id, number, JSON.stringify(plan), String(revision.rationale), now());
      run('UPDATE experiments SET current_version = ?, updated_at = ? WHERE id = ?', number, now(), request.params.id);
      run("UPDATE revisions SET status = 'applied' WHERE id = ?", request.params.revisionId);
      run("UPDATE revisions SET status = 'superseded' WHERE experiment_id = ? AND status = 'pending'", request.params.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return loadExperiment(request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/experiments/:id/finish', async request => {
    const experiment = loadExperiment(request.params.id);
    if (experiment.report) return experiment.report;
    const steps = experiment.plan.steps;
    const completed = steps.filter(step => experiment.progress[step.id]?.done).length;
    const errorCounts: Record<string, number> = { 环境问题: 0, 语法错误: 0, 逻辑错误: 0, 手册有误: 0 };
    for (const message of experiment.messages) {
      const category = message.result.errorCategory;
      if (category && category in errorCounts) errorCounts[category]++;
    }
    const facts = {
      goal: experiment.plan.goal, completed, total: steps.length, errorCounts,
      steps: steps.map(step => ({ title: step.title, done: Boolean(experiment.progress[step.id]?.done), note: experiment.progress[step.id]?.note || '' })),
      messages: experiment.messages.map(message => ({ kind: message.kind, question: message.question, code: String(message.code).slice(0, 1200), errorLog: String(message.errorLog).slice(0, 1200), answer: message.result.answer, errorCategory: message.result.errorCategory })),
      versions: experiment.versions.map(version => ({ number: version.number, rationale: version.rationale })),
    };
    const review = await reviewAgent(facts, caller);
    const report = { ...facts, ...review, generatedAt: now() };
    db.exec('BEGIN');
    try {
      run('INSERT INTO reports(experiment_id, report_json, created_at) VALUES (?, ?, ?)', request.params.id, JSON.stringify(report), now());
      run("UPDATE experiments SET status = 'finished', updated_at = ? WHERE id = ?", now(), request.params.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return report;
  });

  const clientDir = resolve(process.cwd(), 'dist/client');
  if (existsSync(clientDir)) {
    await app.register(fastifyStatic, { root: clientDir, prefix: '/' });
    app.setNotFoundHandler((request, reply) => request.url.startsWith('/api/') ? reply.code(404).send({ error: '接口不存在' }) : reply.sendFile('index.html'));
  }
  return app;
}
