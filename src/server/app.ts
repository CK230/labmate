import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z, ZodError } from 'zod';
import { analyzeExperimentCode, respondToMessage, scanExperimentWorkspace } from './assistant.js';
import { config } from './config.js';
import { importCourseMaterial, listCourses } from './courses.js';
import { callDeepSeek } from './deepseek.js';
import { embed } from './embedding.js';
import { HttpError } from './errors.js';
import { getExperimentDetails, listExperiments } from './experiment-store.js';
import { confirmRevision, createExperiment, finishExperiment, removeExperiment, updateProgress } from './experiments.js';
import { listManuals } from './manual-store.js';
import { deleteManual, importManual } from './manuals.js';
import { createModel, type ModelCaller } from './model.js';
import { LIMITS, listDirectories } from './workspace.js';

type Services = { caller?: ModelCaller; embedder?: typeof embed };
type ExperimentParams = { id: string };

const experimentInput = z.object({
  manualId: z.string(), title: z.string().min(1).max(120), environment: z.string().max(3000),
  courseIds: z.array(z.string().min(1).max(120)).optional(),
});
const courseImportInput = z.union([
  z.strictObject({ courseId: z.string().trim().min(1).max(120) }),
  z.strictObject({ name: z.string().trim().min(1).max(120) }),
]);
const progressInput = z.object({ done: z.boolean(), note: z.string().max(2000).default('') });
const messageInput = z.object({
  kind: z.enum(['question', 'revision']), question: z.string().min(1).max(4000),
  stepId: z.string().min(1).max(120).optional(), replyToMessageId: z.string().min(1).max(120).optional(),
});
const directoriesInput = z.object({ path: z.string().max(1000).optional() });
const scanInput = z.object({ path: z.string().min(1).max(1000) });
const analysisInput = scanInput.extend({
  question: z.string().min(1).max(4000),
  errorLog: z.string().max(20000).default(''),
  files: z.array(z.string().min(1).max(1000)).max(LIMITS.maxFiles).default([]),
});

export async function createApp(services: Services = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 11 * 1024 * 1024 });
  const model = createModel(services.caller ?? callDeepSeek);
  const embedder = services.embedder ?? embed;

  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      const fields = error.issues.map(issue => issue.path.join('.')).join(', ');
      return reply.code(400).send({ error: `数据格式不正确：${fields}` });
    }
    const status = error instanceof HttpError ? error.status : 400;
    return reply.code(status).send({ error: error instanceof Error ? error.message : String(error) });
  });

  app.get('/api/health', async () => ({ ok: true, deepseekConfigured: Boolean(config.apiKey) }));
  app.get('/api/manuals', async () => listManuals());
  app.delete<{ Params: { id: string } }>('/api/manuals/:id', async request => deleteManual(request.params.id));
  app.post('/api/manuals', async request => {
    const upload = await request.file();
    if (!upload) throw new HttpError(400, '请选择 PDF 或 DOCX 手册');
    if (!/\.(pdf|docx)$/i.test(upload.filename)) throw new HttpError(400, '仅支持 PDF 或 DOCX 手册');
    return importManual(upload.filename, await upload.toBuffer(), embedder);
  });

  app.get('/api/courses', async () => listCourses());
  app.post('/api/courses/import', async request => {
    const fields: { courseId?: unknown; name?: unknown } = {};
    let upload: { name: string; data: Buffer } | undefined;
    for await (const part of request.parts({ limits: { fields: 2, fieldSize: 1024 } })) {
      if (part.type === 'file') {
        const data = await part.toBuffer();
        if (part.fieldname !== 'file') throw new HttpError(400, '请选择一份课程资料');
        upload = { name: part.filename, data };
      } else {
        const { fieldname } = part;
        if ((fieldname !== 'courseId' && fieldname !== 'name') || Object.hasOwn(fields, fieldname) || part.valueTruncated) {
          throw new HttpError(400, '请选择已有课程或填写新课程名称');
        }
        fields[fieldname] = part.value;
      }
    }
    if (!upload) throw new HttpError(400, '请选择一份课程资料');
    const target = courseImportInput.safeParse(fields);
    if (!target.success) throw new HttpError(400, '请选择已有课程或填写新课程名称');
    return importCourseMaterial(target.data, upload.name, upload.data, embedder);
  });

  app.get('/api/experiments', async () => listExperiments());
  app.post('/api/experiments', async request => createExperiment(experimentInput.parse(request.body), model));
  app.get<{ Params: ExperimentParams }>('/api/experiments/:id', async request => getExperimentDetails(request.params.id));
  app.delete<{ Params: ExperimentParams }>('/api/experiments/:id', async request => removeExperiment(request.params.id));
  app.patch<{ Params: ExperimentParams & { stepId: string } }>('/api/experiments/:id/steps/:stepId', async request =>
    updateProgress(request.params.id, request.params.stepId, progressInput.parse(request.body)));
  app.post<{ Params: ExperimentParams }>('/api/experiments/:id/messages', async request =>
    respondToMessage(request.params.id, messageInput.parse(request.body), model, embedder));
  app.get('/api/fs/directories', async request => listDirectories(directoriesInput.parse(request.query).path));
  app.post<{ Params: ExperimentParams }>('/api/experiments/:id/workspace/scan', async request =>
    scanExperimentWorkspace(request.params.id, scanInput.parse(request.body).path));
  app.post<{ Params: ExperimentParams }>('/api/experiments/:id/code-analyses', async request =>
    analyzeExperimentCode(request.params.id, analysisInput.parse(request.body), model, embedder));
  app.post<{ Params: ExperimentParams & { revisionId: string } }>('/api/experiments/:id/revisions/:revisionId/apply', async request =>
    confirmRevision(request.params.id, request.params.revisionId));
  app.post<{ Params: ExperimentParams }>('/api/experiments/:id/finish', async request =>
    finishExperiment(request.params.id, model));

  const clientDir = resolve(process.cwd(), 'dist/client');
  if (existsSync(clientDir)) {
    await app.register(fastifyStatic, { root: clientDir, prefix: '/' });
    app.setNotFoundHandler((request, reply) => request.url.startsWith('/api/')
      ? reply.code(404).send({ error: '接口不存在' })
      : reply.sendFile('index.html'));
  }
  return app;
}
