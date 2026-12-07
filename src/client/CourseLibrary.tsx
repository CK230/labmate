import { useRef, useState } from 'react';
import { importCourseDocument } from './creation';
import { Icon } from './ui';
import type { Course, CourseImport } from './types';

type Props = {
  courses: Course[];
  busy: boolean;
  task: (label: string, action: () => Promise<void>) => Promise<void>;
  onCourseImported: (course: Course) => void;
  onError: (message: string) => void;
};

export default function CourseLibrary({ courses, busy, task, onCourseImported, onError }: Props) {
  const [destination, setDestination] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState('');
  const [courseId, setCourseId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [latest, setLatest] = useState<CourseImport | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const existing = destination === 'existing';
  const ready = !busy && file && (existing ? courses.some(course => course.id === courseId) : name.trim());

  return <section className="panel course-library" id="course-library" tabIndex={-1} aria-labelledby="course-library-heading">
    <div className="section-head">
      <span className="step-num"><Icon name="folder" size={18} /></span>
      <div><h2 id="course-library-heading">课程知识库</h2><p>新建实验时可选用这里的资料。</p></div>
    </div>
    <form onSubmit={event => {
      event.preventDefault();
      if (!ready || !file) return;
      void task('正在导入课程资料…', async () => {
        const result = await importCourseDocument(file, existing ? { courseId } : { name });
        setLatest(result);
        setDestination('existing');
        setCourseId(result.course.id);
        setName('');
        setFile(null);
        if (input.current) input.current.value = '';
        onCourseImported(result.course);
      });
    }}>
      <div className="mode-tabs source-tabs" role="group" aria-label="资料导入位置">
        <button type="button" className={!existing ? 'selected' : ''} aria-pressed={!existing} disabled={busy} onClick={() => setDestination('new')}>新建课程</button>
        <button type="button" className={existing ? 'selected' : ''} aria-pressed={existing} disabled={busy || !courses.length} onClick={() => setDestination('existing')}>已有课程</button>
      </div>
      {existing ? <label className="field"><span>课程</span><select value={courseId} disabled={busy} onChange={event => setCourseId(event.target.value)} required>
        <option value="">请选择课程</option>
        {courses.map(course => <option value={course.id} key={course.id}>{course.name}{course.builtIn ? '（内置）' : ''} · {course.documentCount} 份已导入</option>)}
      </select></label> : <label className="field"><span>课程名称</span><input value={name} maxLength={120} disabled={busy} onChange={event => setName(event.target.value)} placeholder="如编译原理" required /></label>}
      <label className="field">
        <span>课程资料 <small>PDF / DOCX / Markdown · 10 MB 以内</small></span>
        <input ref={input} type="file" accept=".pdf,.docx,.md,.markdown" disabled={busy} onChange={event => {
          const selected = event.target.files?.[0];
          if (!selected) { setFile(null); return; }
          const error = !/\.(pdf|docx|md|markdown)$/i.test(selected.name) ? '请选择 PDF、DOCX 或 Markdown 文件。'
            : selected.size > 10 * 1024 * 1024 ? '课程资料超过 10 MB，请选择较小的文件。'
            : !selected.size ? '这个文件是空的，请重新选择。' : '';
          if (error) {
            event.target.value = '';
            setFile(null);
            onError(error);
          } else setFile(selected);
        }} />
      </label>
      <button type="submit" className="button secondary" disabled={!ready}><Icon name="upload" size={16} />导入资料</button>
      {latest && <p className="course-import-result" role="status">「{latest.document.name}」已添加到「{latest.course.name}」。</p>}
    </form>
  </section>;
}
