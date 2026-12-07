import { isDeepStrictEqual } from 'node:util';
import { validateCourseIds } from './courses.js';
import { transaction } from './db.js';
import { HttpError } from './errors.js';
import { getExperimentRecords } from './experiment-memory.js';
import * as store from './experiment-store.js';
import { deleteUnusedManual, manualText } from './manual-store.js';
import { requireManual } from './manuals.js';
import type { Model } from './model.js';
import { generatePlan } from './model-tasks.js';
import { assignStepIds } from './plans.js';
import { collectReportFacts, summarizeExperiment } from './reports.js';

export function requireActive(experimentId: string, message: string) {
  const experiment = store.getExperiment(experimentId);
  if (experiment.status !== 'active') throw new HttpError(400, message);
  return experiment;
}

export function verifyModelTarget(experimentId: string, version: number) {
  const experiment = store.getExperiment(experimentId);
  if (experiment.status !== 'active' || experiment.currentVersion !== version) {
    throw new HttpError(409, '实验状态或方案已变化，请刷新后重试');
  }
}

export async function createExperiment(input: { manualId: string; title: string; environment: string; courseIds?: string[] }, model: Model) {
  requireManual(input.manualId);
  const courseIds = validateCourseIds(input.courseIds ?? []);
  const draft = await generatePlan(manualText(input.manualId), input.environment, model);
  const plan = assignStepIds(draft);
  const experimentId = transaction(() => {
    requireManual(input.manualId);
    return store.insertExperiment({ ...input, courseIds }, plan);
  });
  return store.getExperimentDetails(experimentId);
}

export function removeExperiment(experimentId: string) {
  return transaction(() => {
    const { manualId } = store.getExperiment(experimentId);
    store.deleteExperiment(experimentId);
    return { ok: true, manualDeleted: deleteUnusedManual(manualId) };
  });
}

export function updateProgress(experimentId: string, stepId: string, progress: { done: boolean; note: string }) {
  transaction(() => {
    const { currentVersion } = requireActive(experimentId, '已结束的实验不能修改进度');
    const plan = store.getPlan(experimentId, currentVersion);
    if (!plan.steps.some(step => step.id === stepId)) throw new HttpError(404, '步骤不存在');
    store.saveProgress(experimentId, stepId, progress);
  });
  return store.getExperimentDetails(experimentId);
}

export function confirmRevision(experimentId: string, revisionId: string) {
  transaction(() => {
    const { currentVersion } = requireActive(experimentId, '已结束的实验不能修改方案');
    const revision = store.getRevision(experimentId, revisionId);
    if (revision.status !== 'pending' || revision.baseVersion !== currentVersion) {
      throw new HttpError(409, '修订已失效，请重新生成');
    }
    const current = store.getPlan(experimentId, currentVersion);
    const plan = assignStepIds(revision.plan, current, store.getUsedStepIds(experimentId), { keepUnusedIds: true });
    store.applyRevision(experimentId, revisionId, currentVersion + 1, plan, revision.rationale);
  });
  return store.getExperimentDetails(experimentId);
}

export async function finishExperiment(experimentId: string, model: Model) {
  const { currentVersion, status } = store.getExperiment(experimentId);
  const existing = store.getReport(experimentId);
  if (existing) return existing;
  if (status !== 'active') throw new HttpError(409, '实验已经结束，请刷新后查看');

  const plan = store.getPlan(experimentId, currentVersion);
  const records = getExperimentRecords(experimentId, plan);
  const facts = collectReportFacts(plan.goal, records);
  let narrative;
  try {
    narrative = await summarizeExperiment(facts, records, model);
  } catch (error) {
    const saved = store.getReport(experimentId);
    if (saved) return saved;
    throw error;
  }
  return transaction(() => {
    const saved = store.getReport(experimentId);
    if (saved) return saved;
    verifyModelTarget(experimentId, currentVersion);
    if (!isDeepStrictEqual(records, getExperimentRecords(experimentId, plan))) {
      throw new HttpError(409, '实验记录已变化，请重新生成总结');
    }
    const report = { ...facts, ...narrative, generatedAt: new Date().toISOString() };
    return store.saveReport(experimentId, report);
  });
}
