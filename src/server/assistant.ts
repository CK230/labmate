import { isDeepStrictEqual } from 'node:util';
import { findCourseEvidence } from './courses.js';
import { transaction } from './db.js';
import type { embed } from './embedding.js';
import { HttpError } from './errors.js';
import { getAssistanceMemory, getExperimentRecords, getExperimentSteps } from './experiment-memory.js';
import * as store from './experiment-store.js';
import { requireActive, verifyModelTarget } from './experiments.js';
import { findManualEvidence } from './manuals.js';
import type { Model } from './model.js';
import { analyzeCode, answerQuestion, proposeRevision } from './model-tasks.js';
import { assignStepIds } from './plans.js';
import { packWorkspace, scanWorkspace } from './workspace.js';

async function getEvidence(manualId: string, courses: readonly { id: string }[], query: string, embedder: typeof embed) {
  const { evidence, vector } = await findManualEvidence(manualId, query, embedder);
  const courseEvidence = courses.length
    ? await findCourseEvidence(courses.map(course => course.id), vector, embedder)
    : undefined;
  return { evidence, courseEvidence };
}

export async function respondToMessage(
  experimentId: string, request: { kind: 'question' | 'revision'; question: string } & store.MessageAnchors,
  model: Model, embedder: typeof embed,
) {
  const experiment = requireActive(experimentId, '已结束的实验不能继续提问');
  const { manualId, environment, currentVersion, courses } = experiment;
  const { question, stepId, replyToMessageId } = request;
  const plan = store.getPlan(experimentId, currentVersion);
  const memory = getAssistanceMemory(getExperimentRecords(experimentId, plan));
  const step = stepId ? memory.steps.find(item => item.id === stepId) : undefined;
  const replyTo = replyToMessageId ? memory.messages.find(item => item.id === replyToMessageId) : undefined;
  if (stepId && !step) throw new HttpError(400, '该步骤不属于本实验的当前方案');
  if (replyToMessageId && !replyTo) throw new HttpError(400, '该提问记录不属于本实验');
  const query = [question, step?.title, replyTo?.question].filter(Boolean).join('\n');
  const evidence = await getEvidence(manualId, courses, query, embedder);
  const context = { question, environment, plan, memory, step, replyTo, ...evidence };
  if (request.kind === 'revision') {
    const draft = await proposeRevision(context, model);
    return transaction(() => {
      verifyModelTarget(experimentId, currentVersion);
      const revised = assignStepIds(draft.plan, plan, store.getUsedStepIds(experimentId));
      return store.insertRevision(experimentId, currentVersion, revised, draft.rationale, draft.courseReferences);
    });
  }
  const answer = await answerQuestion(context, model);
  return transaction(() => {
    verifyModelTarget(experimentId, currentVersion);
    return store.insertAnswer(experimentId, question, answer, { stepId, replyToMessageId });
  });
}

async function scanCode(path: string) {
  const scan = await scanWorkspace(path);
  if (!scan.files.length) throw new HttpError(400, '该文件夹中未找到可分析的代码文件');
  return scan;
}

export function scanExperimentWorkspace(experimentId: string, path: string) {
  requireActive(experimentId, '已结束的实验不能分析代码');
  return scanCode(path);
}

export async function analyzeExperimentCode(
  experimentId: string, input: { path: string; question: string; errorLog: string; files: string[] }, model: Model, embedder: typeof embed,
) {
  const { manualId, environment, currentVersion, courses } = requireActive(experimentId, '已结束的实验不能分析代码');
  const plan = store.getPlan(experimentId, currentVersion);
  const memory = getAssistanceMemory(getExperimentRecords(experimentId, plan));
  const scan = await scanCode(input.path);
  const available = new Set(scan.files.map(file => file.path));
  const requested = [...new Set(input.files)];
  if (requested.some(file => !available.has(file))) {
    throw new HttpError(400, '部分所选文件不在工作区扫描结果中，请重新扫描并确认文件范围');
  }
  const packed = await packWorkspace(scan.root, requested.length ? requested : [...available]);
  if (!packed.files.length) throw new HttpError(400, '所选文件没有可读取的文本内容');
  const { question, errorLog } = input;
  const query = [question, errorLog.slice(0, 1500)].filter(Boolean).join('\n');
  const evidence = await getEvidence(manualId, courses, query, embedder);
  const { batchCount, ...result } = await analyzeCode({
    question, errorLog, environment, plan, memory, ...evidence,
    workspace: { tree: packed.tree, files: packed.files, omitted: packed.omitted, scanTruncated: scan.truncated },
  }, model);
  const files = {
    batchCount, scanTruncated: scan.truncated,
    included: packed.files.map(({ path, language, chars, truncated }) => ({ path, language, chars, truncated })),
    omitted: packed.omitted,
  };
  return transaction(() => {
    verifyModelTarget(experimentId, currentVersion);
    if (!isDeepStrictEqual({ steps: memory.steps, archivedSteps: memory.archivedSteps }, getExperimentSteps(experimentId, plan))) {
      throw new HttpError(409, '实验进度已变化，请重新分析');
    }
    return store.insertCodeAnalysis(experimentId, { workspacePath: scan.root, question, files, result });
  });
}
