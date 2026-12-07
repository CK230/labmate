import * as store from './experiment-store.js';
import type { Plan } from './schema.js';

export function getExperimentSteps(experimentId: string, plan: Plan) {
  const saved = store.getRecordedProgress(experimentId);
  const byId = new Map(saved.map(record => [record.id, record]));
  const currentIds = new Set(plan.steps.map(step => step.id));
  const steps = plan.steps.map(({ id, title }) => ({
    id, title, done: byId.get(id)?.done ?? false, note: byId.get(id)?.note ?? '',
    updatedAt: byId.get(id)?.updatedAt ?? null,
  }));

  const archived = saved.filter(record => !currentIds.has(record.id) && (record.done || record.note.trim()));
  const historicalTitles = new Map<string, string>();
  if (archived.length) {
    for (const version of store.getVersions(experimentId)) {
      for (const { id, title } of version.plan.steps) {
        if (!historicalTitles.has(id)) historicalTitles.set(id, title);
      }
    }
  }
  const archivedSteps = archived.map(record => ({
    ...record, title: historicalTitles.get(record.id) ?? '历史步骤',
  }));
  return { steps, archivedSteps };
}

export function getExperimentRecords(experimentId: string, plan: Plan) {
  return {
    ...getExperimentSteps(experimentId, plan),
    messages: store.getMessages(experimentId),
    codeAnalyses: store.getCodeAnalyses(experimentId),
    versions: store.getVersionNotes(experimentId),
  };
}

export function getAssistanceMemory(records: ReturnType<typeof getExperimentRecords>) {
  return {
    steps: records.steps,
    archivedSteps: records.archivedSteps,
    messages: records.messages.map(({ result, ...record }) => ({
      ...record, result: { answer: result.answer ?? '' },
    })),
    codeAnalyses: records.codeAnalyses.map(({ id, createdAt, workspacePath, question, files, result }) => ({
      id, createdAt, workspacePath, question, files,
      result: { answer: result.answer, summary: result.summary, findings: result.findings, planAlignment: result.planAlignment },
    })),
    versions: records.versions,
  };
}

export type ExperimentMemory = ReturnType<typeof getAssistanceMemory>;
