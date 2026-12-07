import type { CourseReference } from './courses.js';
import { all, get, id, now, run } from './db.js';
import { HttpError } from './errors.js';
import { planSchema, type Answer, type CodeAnalysis, type Plan } from './schema.js';
import type { Report } from './reports.js';
import type { OmittedFile, PackedFile } from './workspace.js';

type ExperimentRow = {
  id: string; title: string; manual_id: string; manual_name: string; environment: string;
  status: string; current_version: number; created_at: string; updated_at: string;
};
type VersionRow = { number: number; rationale: string; plan_json: string; created_at: string };
type RevisionRow = { id: string; base_version: number; rationale: string; plan_json: string; status: string; created_at: string; references_json: string | null };
type MessageRow = { id: string; question: string; answer_json: string; created_at: string };
export type MessageAnchors = { stepId?: string; replyToMessageId?: string };
type AnalysisRow = { id: string; workspace_path: string; question: string; files_json: string; result_json: string; created_at: string };
type AnalysisFiles = {
  included: Omit<PackedFile, 'content'>[]; omitted: OmittedFile[]; batchCount?: number; scanTruncated?: boolean;
};
type CourseReferences = { courseReferences?: CourseReference[] };
type Analysis = { workspacePath: string; question: string; files: AnalysisFiles; result: CodeAnalysis & CourseReferences };

const readPlan = (value: string) => planSchema.parse(JSON.parse(value));

export function listExperiments() {
  return all(`SELECT e.id, e.title, e.status, e.updated_at, m.name AS manual_name
    FROM experiments e JOIN manuals m ON m.id = e.manual_id ORDER BY e.updated_at DESC`);
}

export function getExperiment(id: string) {
  const row = get<ExperimentRow>(`SELECT e.*, m.name AS manual_name
    FROM experiments e JOIN manuals m ON m.id = e.manual_id WHERE e.id = ?`, id);
  if (!row) throw new HttpError(404, '实验不存在');
  const courses = all<{ id: string; name: string }>(`SELECT c.id, c.name FROM experiment_courses ec
    JOIN courses c ON c.id = ec.course_id WHERE ec.experiment_id = ? ORDER BY ec.rowid`, id);
  return {
    id: row.id, title: row.title, manualId: row.manual_id, manualName: row.manual_name, environment: row.environment,
    status: row.status, currentVersion: row.current_version, createdAt: row.created_at, updatedAt: row.updated_at, courses,
  };
}

export function getPlan(experimentId: string, version: number) {
  const row = get<{ plan_json: string }>('SELECT plan_json FROM versions WHERE experiment_id = ? AND number = ?', experimentId, version);
  if (!row) throw new HttpError(404, '方案版本不存在');
  return readPlan(row.plan_json);
}

export function getRecordedProgress(experimentId: string) {
  return all<{ step_id: string; done: number; note: string; updated_at: string }>(
    'SELECT step_id, done, note, updated_at FROM step_progress WHERE experiment_id = ? ORDER BY step_id', experimentId,
  ).map(row => ({ id: row.step_id, done: Boolean(row.done), note: row.note, updatedAt: row.updated_at }));
}

export function getProgress(experimentId: string) {
  return Object.fromEntries(getRecordedProgress(experimentId).map(({ id, done, note }) => [id, { done, note }]));
}

function decodeMessage(row: MessageRow) {
  const { answer, courseReferences, anchors }: Answer & CourseReferences & { anchors?: MessageAnchors } = JSON.parse(row.answer_json);
  return {
    id: row.id, question: row.question, createdAt: row.created_at, ...anchors,
    result: { answer, ...(courseReferences?.length && { courseReferences }) },
  };
}

export function getMessages(experimentId: string) {
  return all<MessageRow>(`SELECT id, question, answer_json, created_at FROM messages
    WHERE experiment_id = ? ORDER BY created_at, rowid`, experimentId).map(decodeMessage);
}

export function getVersions(experimentId: string) {
  return all<VersionRow>(`SELECT number, rationale, created_at, plan_json FROM versions
    WHERE experiment_id = ? ORDER BY number DESC`, experimentId).map(row => ({
    number: row.number, rationale: row.rationale, createdAt: row.created_at, plan: readPlan(row.plan_json),
  }));
}

export function getVersionNotes(experimentId: string) {
  return all<{ number: number; rationale: string; created_at: string }>(`SELECT number, rationale, created_at FROM versions
    WHERE experiment_id = ? ORDER BY number DESC`, experimentId)
    .map(({ number, rationale, created_at }) => ({ number, rationale, createdAt: created_at }));
}

function decodeRevision(row: RevisionRow) {
  const courseReferences: CourseReference[] | undefined = row.references_json ? JSON.parse(row.references_json) : undefined;
  return {
    id: row.id, baseVersion: row.base_version, rationale: row.rationale, plan: readPlan(row.plan_json), createdAt: row.created_at,
    ...(courseReferences?.length && { courseReferences }),
  };
}

export function getRevision(experimentId: string, revisionId: string) {
  const row = get<RevisionRow>(`SELECT r.*, c.references_json FROM revisions r
    LEFT JOIN revision_course_references c ON c.revision_id = r.id
    WHERE r.experiment_id = ? AND r.id = ?`, experimentId, revisionId);
  if (!row) throw new HttpError(404, '修订不存在');
  return { ...decodeRevision(row), status: row.status };
}

export function getCodeAnalyses(experimentId: string) {
  return all<AnalysisRow>(`SELECT * FROM code_analyses WHERE experiment_id = ?
    ORDER BY created_at DESC, rowid DESC`, experimentId).map(row => {
    const result: Partial<CodeAnalysis> & CourseReferences = JSON.parse(row.result_json);
    const files: AnalysisFiles = JSON.parse(row.files_json);
    return {
      id: row.id, workspacePath: row.workspace_path, question: row.question, files, createdAt: row.created_at,
      result: {
        answer: result.answer || '', summary: result.summary, findings: result.findings || [], planAlignment: result.planAlignment || '',
        ...(result.courseReferences?.length && { courseReferences: result.courseReferences }),
      },
    };
  });
}

export function getReport(experimentId: string): Report | null {
  const row = get<{ report_json: string }>('SELECT report_json FROM reports WHERE experiment_id = ?', experimentId);
  return row ? JSON.parse(row.report_json) : null;
}

export function getExperimentDetails(experimentId: string) {
  const experiment = getExperiment(experimentId);
  return {
    ...experiment,
    plan: getPlan(experimentId, experiment.currentVersion),
    progress: getProgress(experimentId),
    messages: getMessages(experimentId),
    versions: getVersions(experimentId),
    pending: all<RevisionRow>(`SELECT r.*, c.references_json FROM revisions r
      LEFT JOIN revision_course_references c ON c.revision_id = r.id
      WHERE r.experiment_id = ? AND r.status = 'pending' ORDER BY r.created_at DESC, r.rowid DESC`, experimentId).map(decodeRevision),
    codeAnalyses: getCodeAnalyses(experimentId),
    report: getReport(experimentId),
  };
}

export function getUsedStepIds(experimentId: string): Set<string> {
  const used = new Set(Object.keys(getProgress(experimentId)));
  for (const version of getVersions(experimentId)) {
    for (const step of version.plan.steps) used.add(step.id);
  }
  return used;
}

function touchExperiment(experimentId: string, timestamp: string) {
  run('UPDATE experiments SET updated_at = ? WHERE id = ?', timestamp, experimentId);
}

function insertVersion(experimentId: string, number: number, plan: Plan, rationale: string, timestamp: string) {
  run('INSERT INTO versions(id, experiment_id, number, plan_json, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id(), experimentId, number, JSON.stringify(plan), rationale, timestamp);
}

export function insertExperiment(input: { manualId: string; title: string; environment: string; courseIds: readonly string[] }, plan: Plan) {
  const experimentId = id();
  const timestamp = now();
  run(`INSERT INTO experiments(id, manual_id, title, environment, current_version, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, 'active', ?, ?)`, experimentId, input.manualId, input.title, input.environment, timestamp, timestamp);
  for (const courseId of input.courseIds) {
    run('INSERT INTO experiment_courses (experiment_id, course_id) VALUES (?, ?)', experimentId, courseId);
  }
  insertVersion(experimentId, 1, plan, '依据实验手册生成初始方案', timestamp);
  return experimentId;
}

export function deleteExperiment(experimentId: string) {
  run('DELETE FROM experiments WHERE id = ?', experimentId);
}

export function saveProgress(experimentId: string, stepId: string, input: { done: boolean; note: string }) {
  const timestamp = now();
  run(`INSERT INTO step_progress(experiment_id, step_id, done, note, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(experiment_id, step_id) DO UPDATE SET done=excluded.done, note=excluded.note, updated_at=excluded.updated_at`,
  experimentId, stepId, input.done ? 1 : 0, input.note, timestamp);
  touchExperiment(experimentId, timestamp);
}

export function insertAnswer(experimentId: string, question: string, answer: Answer & CourseReferences, anchors: MessageAnchors) {
  const messageId = id();
  const timestamp = now();
  const record = anchors.stepId || anchors.replyToMessageId ? { ...answer, anchors } : answer;
  run(`INSERT INTO messages(id, experiment_id, kind, question, code, error_log, answer_json, created_at)
    VALUES (?, ?, 'question', ?, '', '', ?, ?)`, messageId, experimentId, question, JSON.stringify(record), timestamp);
  touchExperiment(experimentId, timestamp);
  return { id: messageId, ...answer, createdAt: timestamp };
}

export function insertRevision(experimentId: string, baseVersion: number, plan: Plan, rationale: string, courseReferences?: CourseReference[]) {
  const revisionId = id();
  run(`INSERT INTO revisions(id, experiment_id, base_version, plan_json, rationale, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)`, revisionId, experimentId, baseVersion, JSON.stringify(plan), rationale, now());
  if (courseReferences?.length) {
    run('INSERT INTO revision_course_references (revision_id, references_json) VALUES (?, ?)', revisionId, JSON.stringify(courseReferences));
  }
  return { revisionId, rationale, plan, ...(courseReferences?.length && { courseReferences }) };
}

export function applyRevision(experimentId: string, revisionId: string, number: number, plan: Plan, rationale: string) {
  const timestamp = now();
  insertVersion(experimentId, number, plan, rationale, timestamp);
  run('UPDATE experiments SET current_version = ?, updated_at = ? WHERE id = ?', number, timestamp, experimentId);
  run("UPDATE revisions SET status = 'applied' WHERE id = ?", revisionId);
  run("UPDATE revisions SET status = 'superseded' WHERE experiment_id = ? AND status = 'pending'", experimentId);
}

export function insertCodeAnalysis(experimentId: string, analysis: Analysis) {
  const analysisId = id();
  const timestamp = now();
  run(`INSERT INTO code_analyses(id, experiment_id, workspace_path, question, files_json, result_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, analysisId, experimentId, analysis.workspacePath, analysis.question,
  JSON.stringify(analysis.files), JSON.stringify(analysis.result), timestamp);
  touchExperiment(experimentId, timestamp);
  return { id: analysisId, ...analysis, createdAt: timestamp };
}

export function saveReport(experimentId: string, report: Report) {
  run('INSERT INTO reports(experiment_id, report_json, created_at) VALUES (?, ?, ?)', experimentId, JSON.stringify(report), report.generatedAt);
  run("UPDATE experiments SET status = 'finished', updated_at = ? WHERE id = ?", report.generatedAt, experimentId);
  return report;
}
