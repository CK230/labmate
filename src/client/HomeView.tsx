import { useRef, useState } from 'react';
import { date } from './api';
import CourseLibrary from './CourseLibrary';
import { Icon } from './ui';
import type { Course, Listed, Manual } from './types';

type Props = {
  experiments: Listed[]; manuals: Manual[]; loading: boolean; busy: string;
  file: File | null; manualId: string; title: string; environment: string;
  courses: Course[]; courseIds: string[]; coursesLoading: boolean;
  onFile: (file: File | null) => void; onManual: (manual: Manual | undefined) => void;
  onTitle: (value: string) => void; onEnvironment: (value: string) => void;
  onCreate: () => void; onOpen: (id: string) => void; onDelete: (id: string, title: string) => void;
  onDeleteManual: (manual: Manual) => void; onError: (message: string) => void;
  onToggleCourse: (id: string, checked: boolean) => void;
  onCourseImported: (course: Course) => void;
  task: (label: string, action: () => Promise<void>) => Promise<void>;
};

export default function HomeView(props: Props) {
  const { experiments, manuals, loading, busy, file, manualId, title, environment } = props;
  const [source, setSource] = useState<'upload' | 'saved'>(manualId && !file ? 'saved' : 'upload');
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const input = useRef<HTMLInputElement>(null);
  const activeCount = experiments.filter(item => item.status === 'active').length;
  const selectedManual = manuals.find(item => item.id === manualId);
  const usingSaved = source === 'saved' && manuals.length > 0;
  const hasManual = Boolean(file || manualId);
  const searchTerm = query.trim().toLocaleLowerCase();
  const hasFilter = Boolean(searchTerm || filter !== 'all');
  const filtered = experiments.filter(item =>
    (filter === 'all' || item.status === filter) &&
    `${item.title} ${item.manual_name}`.toLocaleLowerCase().includes(searchTerm));
  const chooseFile = (selected: File | undefined) => {
    if (!selected) return;
    if (!/\.(pdf|docx)$/i.test(selected.name)) return props.onError('请选择 PDF 或 DOCX 手册。');
    if (selected.size > 10 * 1024 * 1024) return props.onError('请选择 10 MB 以内的手册。');
    if (!selected.size) return props.onError('这个文件是空的，请重新选择。');
    props.onFile(selected);
  };
  const jumpTo = (id: string) => {
    const section = document.getElementById(id);
    section?.scrollIntoView({ block: 'start' });
    section?.focus({ preventScroll: true });
  };
  return <div className="home content">
    <header className="home-heading">
      <h1>实验工作台</h1>
      <div className="home-actions">
        <button className="button secondary" onClick={() => jumpTo('course-library')}><Icon name="folder" size={17} />课程知识库</button>
        <button className="button primary" onClick={() => jumpTo('create-experiment')} disabled={Boolean(busy)}><Icon name="plus" size={17} />新建实验</button>
      </div>
    </header>
    <div className="home-grid">
      <section className="experiments-section" aria-labelledby="experiments-heading">
        <div className="overview-strip" role="group" aria-label="实验概览">
          <div className="overview-item">
            <span className="overview-icon"><Icon name="plan" /></span>
            <div><strong>{activeCount}</strong><span>进行中</span></div>
          </div>
          <div className="overview-item">
            <span className="overview-icon neutral"><Icon name="check" /></span>
            <div><strong>{experiments.length - activeCount}</strong><span>已完成</span></div>
          </div>
        </div>
        <div className="section-title"><h2 id="experiments-heading">我的实验</h2></div>
        <div className="experiment-toolbar">
          <div className="mode-tabs compact" role="group" aria-label="筛选实验状态">
            {[['all', '全部'], ['active', '进行中'], ['finished', '已完成']].map(([key, label]) => <button key={key} aria-pressed={filter === key} className={filter === key ? 'selected' : ''} onClick={() => setFilter(key)}>{label}</button>)}
          </div>
          <div className="search-field">
            <Icon name="search" size={16} />
            <input aria-label="搜索实验" placeholder="搜索实验…" value={query} onChange={event => setQuery(event.target.value)} />
            {query && <button className="icon-button" aria-label="清空搜索" onClick={() => setQuery('')}><Icon name="close" size={14} /></button>}
          </div>
        </div>
        {loading ? <div className="skeleton-list" role="status" aria-label="正在读取实验列表">{[0, 1, 2].map(index => <div className="skeleton" key={index} />)}</div> : filtered.length ? <div className="experiment-list">{filtered.map(item => <article key={item.id} className="experiment-row">
          <button className="experiment-open" onClick={() => props.onOpen(item.id)} disabled={Boolean(busy)}>
            <span className={`experiment-icon ${item.status === 'finished' ? 'finished' : ''}`}><Icon name={item.status === 'finished' ? 'check' : 'folder'} size={20} /></span>
            <span className="experiment-name">
              <span className="experiment-title">{item.title}</span>
              {item.title !== item.manual_name.replace(/\.(pdf|docx)$/i, '') && <span className="experiment-file">{item.manual_name}</span>}
              <time className="experiment-date" dateTime={item.updated_at}><Icon name="clock" size={12} />{date(item.updated_at)}</time>
            </span>
            <span className={`pill ${item.status === 'finished' ? 'finished' : ''}`}>{item.status === 'finished' ? '已完成' : '进行中'}</span>
            <Icon name="chevron" size={15} />
          </button>
          <button className="icon-button experiment-delete" onClick={() => props.onDelete(item.id, item.title)} disabled={Boolean(busy)} aria-label={`删除实验：${item.title}`} title="删除实验"><Icon name="trash" size={16} /></button>
        </article>)}</div> : <div className="empty experiment-empty">
          <span className="empty-icon"><Icon name={hasFilter ? 'search' : 'folder'} size={23} /></span>
          <h3>{hasFilter ? '没有符合条件的实验' : '还没有实验'}</h3>
          {hasFilter ? <button className="text-button" onClick={() => { setQuery(''); setFilter('all'); }}>清除筛选</button> : <p>选择一份实验手册即可开始。</p>}
        </div>}
      </section>
      <section className="panel setup" id="create-experiment" tabIndex={-1} aria-labelledby="create-heading">
        <div className="section-head"><span className="step-num"><Icon name="plus" size={18} /></span><h2 id="create-heading">新建实验</h2></div>
        <div className="setup-flow" role="group" aria-label="新建实验流程">
          <span className={hasManual ? 'ready' : 'current'} aria-current={hasManual ? undefined : 'step'}><i>{hasManual ? <Icon name="check" size={11} /> : '1'}</i>选择手册</span><b />
          <span className={hasManual ? 'current' : ''} aria-current={hasManual ? 'step' : undefined}><i>2</i>填写信息</span><b />
          <span><i>3</i>开始实验</span>
        </div>
        {manuals.length > 0 && <div className="mode-tabs source-tabs" role="group" aria-label="手册来源"><button className={!usingSaved ? 'selected' : ''} aria-pressed={!usingSaved} disabled={Boolean(busy)} onClick={() => { if (!usingSaved) return; setSource('upload'); props.onManual(undefined); }}>上传手册</button><button className={usingSaved ? 'selected' : ''} aria-pressed={usingSaved} disabled={Boolean(busy)} onClick={() => { if (usingSaved) return; setSource('saved'); props.onFile(null); }}>已上传手册 <span>{manuals.length}</span></button></div>}
        {!usingSaved ? <>
          <input ref={input} className="visually-hidden" type="file" accept=".pdf,.docx" aria-label="选择实验手册文件" tabIndex={-1} onChange={event => { chooseFile(event.target.files?.[0]); event.currentTarget.value = ''; }} />
          <button type="button" className={`upload-zone ${dragging ? 'dragging' : ''} ${file ? 'has-file' : ''}`} disabled={Boolean(busy)} onClick={() => input.current?.click()} onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); if (busy) return; if (event.dataTransfer.files.length !== 1) return props.onError('一次请选择一份实验手册。'); chooseFile(event.dataTransfer.files[0]); }}>
            <span className="upload-icon"><Icon name={file ? 'file' : 'upload'} size={19} /></span>
            <span className="upload-zone-label">
              <strong>{file ? file.name : dragging ? '松开即可选择' : '拖入手册或点击选择'}</strong>
              <small>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点击更换` : '文字版 PDF / DOCX · 10 MB 以内'}</small>
            </span>
          </button>
          {file && <div className="file-selection-status"><button className="text-button" disabled={Boolean(busy)} onClick={() => props.onFile(null)}>移除手册</button></div>}
        </> : <label className="field manual-field"><span>实验手册</span><select value={manualId} disabled={Boolean(busy)} onChange={event => props.onManual(manuals.find(item => item.id === event.target.value))}><option value="">选择已上传的手册</option>{manuals.map(manual => <option key={manual.id} value={manual.id}>{manual.name}</option>)}</select></label>}
        {usingSaved && selectedManual?.experimentCount === 0 && <button className="text-button danger-text manual-delete" onClick={() => props.onDeleteManual(selectedManual)} disabled={Boolean(busy)}><Icon name="trash" size={13} />删除所选手册</button>}
        <label className="field"><span>实验名称</span><input maxLength={120} value={title} disabled={Boolean(busy)} onChange={event => props.onTitle(event.target.value)} placeholder="选好手册后自动填入" /></label>
        <label className="field"><span>实验环境 <small>选填</small></span><textarea rows={2} maxLength={3000} value={environment} disabled={Boolean(busy)} onChange={event => props.onEnvironment(event.target.value)} placeholder="如 macOS、Python 3.11" /></label>
        <fieldset className="course-picker" disabled={Boolean(busy)}>
          <legend>参考课程 <small>选填</small></legend>
          {props.courses.length ? <div className="course-options">
            {props.courses.map(course => <label className="course-option" key={course.id}>
              <input type="checkbox" checked={props.courseIds.includes(course.id)} onChange={event => props.onToggleCourse(course.id, event.target.checked)} />
              <span>{course.name}</span>
            </label>)}
          </div> : <p role="status">{props.coursesLoading ? '正在加载课程…' : '还没有课程，导入资料后可选。'}</p>}
        </fieldset>
        <button className="button primary full" onClick={props.onCreate} disabled={Boolean(busy) || !hasManual}>{busy ? <><span className="spinner" />请稍候…</> : <>生成方案并开始<Icon name="arrow" size={17} /></>}</button>
      </section>
      <CourseLibrary courses={props.courses} busy={Boolean(busy) || props.coursesLoading} task={props.task} onCourseImported={props.onCourseImported} onError={props.onError} />
    </div>
  </div>;
}
