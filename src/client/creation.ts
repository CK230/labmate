import { api, json } from './api';
import type { CourseImport, Experiment } from './types';

type Draft = { file: File | null; manualId: string; title: string; environment: string; courseIds?: string[] };
type ExperimentInput = Omit<Draft, 'file'>;
export type CourseImportTarget = { name: string } | { courseId: string };
type Requests = {
  upload: (file: File) => Promise<{ id: string }>;
  generate: (input: ExperimentInput) => Promise<Experiment>;
};
const requests: Requests = {
  upload: file => { const form = new FormData(); form.append('file', file); return api('/manuals', { method: 'POST', body: form }); },
  generate: input => api('/experiments', { method: 'POST', ...json(input) }),
};

export async function createFromDraft(draft: Draft, events: {
  onUploaded: (id: string) => void | Promise<void>;
  onStage: (label: string) => void;
}, services: Requests = requests): Promise<Experiment> {
  let manualId = draft.manualId;
  if (!manualId && draft.file) {
    events.onStage('正在导入并阅读实验手册…');
    const result = await services.upload(draft.file);
    manualId = result.id;
    // Publish the ID before generating, so a failed generation can be retried
    // against this same manual instead of uploading another copy.
    await events.onUploaded(manualId);
  }
  if (!manualId) throw new Error('请先选择一份实验手册');
  events.onStage('正在根据完整手册生成实验方案…');
  return services.generate({
    manualId,
    title: (draft.title.trim() || draft.file?.name.replace(/\.(pdf|docx)$/i, '') || '未命名实验').slice(0, 120),
    environment: draft.environment,
    ...(draft.courseIds?.length ? { courseIds: draft.courseIds } : {}),
  });
}

export function importCourseDocument(file: File, target: CourseImportTarget) {
  const form = new FormData();
  if ('name' in target) form.set('name', target.name.trim());
  else form.set('courseId', target.courseId);
  form.set('file', file);
  return api<CourseImport>('/courses/import', { method: 'POST', body: form });
}
