import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import AssistantView from './AssistantView';
import CodeWorkspace from './CodeWorkspace';
import PlanView from './PlanView';
import ReviewView from './ReviewView';
import VersionsView from './VersionsView';
import HomeView from './HomeView';
import { BusyStatus, ConfirmDialog, Icon, type Confirmation, type IconName } from './ui';
import { api, json } from './api';
import { createFromDraft } from './creation';
import { experimentPath, navigate, pageTitles, useRoute } from './router';
import type { CodeDraft, Course, Experiment, Listed, Manual, Plan, Step } from './types';
import './style.css';
import './home.css';

type MessageResponse = { id: string; answer: string; createdAt: string };
type RevisionResponse = { revisionId: string; rationale: string; plan: Plan };
type AssistantDraft = {
  mode: 'question' | 'revision'; question: string; stepId?: string; replyToMessageId?: string;
};
const emptyAssistantDraft: AssistantDraft = { mode: 'question', question: '' };

function App() {
  const route = useRoute();
  const [list, setList] = useState<Listed[]>([]);
  const [manuals, setManuals] = useState<Manual[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(true);
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNoticeState] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const taskRunning = useRef(false);
  const setNotice = (message: string, tone: 'success' | 'error' | 'info' = 'success') => setNoticeState(message ? { message, tone } : null);
  const [file, setFile] = useState<File | null>(null);
  const [manualId, setManualId] = useState('');
  const [title, setTitle] = useState('');
  const [environment, setEnvironment] = useState('');
  const [assistantDraft, setAssistantDraft] = useState(emptyAssistantDraft);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loadingExperiment, setLoadingExperiment] = useState(false);
  const [codeDraft, setCodeDraft] = useState<CodeDraft>(() => ({
    path: localStorage.getItem('labmate.workspacePath') || '',
    scan: null,
    selected: [],
    requirement: '',
    errorLog: '',
  }));

  const routeExperimentId = route.page === 'home' ? null : route.experimentId;
  const routeDetailId = route.page === 'home' ? undefined : route.detailId;
  const replyToMessageId = route.page === 'assistant' ? route.detailId : undefined;
  const { mode, question, stepId } = assistantDraft.replyToMessageId === replyToMessageId ? assistantDraft : emptyAssistantDraft;
  const updateAssistantDraft = (patch: Partial<Pick<AssistantDraft, 'mode' | 'question'>>) => setAssistantDraft(previous => ({
    ...(previous.replyToMessageId === replyToMessageId ? previous : emptyAssistantDraft), replyToMessageId, ...patch,
  }));

  const refreshList = async () => {
    const [experiments, savedManuals] = await Promise.all([api<Listed[]>('/experiments'), api<Manual[]>('/manuals')]);
    setList(experiments); setManuals(savedManuals);
    setManualId(current => savedManuals.some(manual => manual.id === current) ? current : '');
  };
  const fetchExperiment = async (id: string) => {
    const data = await api<Experiment>(`/experiments/${id}`);
    setExperiment(data);
    return data;
  };
  const applyExperiment = (data: Experiment, resetDraft = true) => {
    setExperiment(data);
    setNotes(Object.fromEntries(Object.entries(data.progress).map(([key, value]) => [key, value.note])));
    setAssistantDraft(emptyAssistantDraft);
    localStorage.setItem('labmate.activeExperiment', data.id);
    if (resetDraft) {
      setCodeDraft(previous => ({ ...previous, scan: null, selected: [], requirement: '', errorLog: '' }));
    }
  };
  const goHome = () => {
    localStorage.removeItem('labmate.activeExperiment');
    navigate('/');
  };
  const openExperiment = (id: string) => {
    localStorage.setItem('labmate.activeExperiment', id);
    navigate(experimentPath(id, 'plan'));
  };

  useEffect(() => {
    let cancelled = false;
    refreshList().catch(error => { if (!cancelled) setNotice(error instanceof Error ? error.message : String(error), 'error'); }).finally(() => {
      if (cancelled) return;
      setListLoading(false);
      const hash = window.location.hash;
      if (!hash || hash === '#/' || hash === '#') {
        const saved = localStorage.getItem('labmate.activeExperiment');
        if (saved) navigate(experimentPath(saved, 'plan'));
      }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<Course[]>('/courses')
      .then(result => { if (!cancelled) setCourses(result); })
      .catch(() => { if (!cancelled) setNotice('课程资料暂时加载失败，仍可用手册新建实验。', 'info'); })
      .finally(() => { if (!cancelled) setCoursesLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!routeExperimentId) { setExperiment(null); setLoadingExperiment(false); return; }
    if (experiment?.id === routeExperimentId) { setLoadingExperiment(false); return; }
    let cancelled = false;
    setLoadingExperiment(true);
    api<Experiment>(`/experiments/${routeExperimentId}`)
      .then(data => { if (!cancelled) applyExperiment(data); })
      .catch(error => {
        if (cancelled) return;
        setNotice(error instanceof Error ? error.message : String(error), 'error');
        localStorage.removeItem('labmate.activeExperiment');
        navigate('/');
      })
      .finally(() => { if (!cancelled) setLoadingExperiment(false); });
    return () => { cancelled = true; };
  }, [routeExperimentId]);

  useEffect(() => {
    const label = route.page === 'home' ? '首页' : pageTitles[route.page];
    document.title = `${experiment?.id === routeExperimentId ? `${experiment.title} · ` : ''}${label} · LabMate`;
    window.scrollTo(0, 0);
  }, [route.page, routeDetailId, routeExperimentId, experiment?.title]);

  useEffect(() => {
    if (!notice || notice.tone === 'error') return;
    const timer = window.setTimeout(() => setNoticeState(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const task = async (label: string, action: () => Promise<void>) => {
    if (taskRunning.current) return;
    taskRunning.current = true;
    setBusy(label); setNotice('');
    try { await action(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(''); taskRunning.current = false; }
  };
  const updateCodeDraft = (patch: Partial<CodeDraft>) => setCodeDraft(previous => ({ ...previous, ...patch }));

  const create = () => task('正在准备实验资料…', async () => {
    const data = await createFromDraft({ file, manualId, title, environment, courseIds }, {
      onStage: setBusy,
      onUploaded: async id => { setManualId(id); await refreshList(); },
    });
    setFile(null); setManualId(''); setTitle(''); setEnvironment(''); setCourseIds([]);
    applyExperiment(data);
    navigate(experimentPath(data.id, 'plan'));
    void refreshList().catch(() => setNotice('实验已创建，列表暂未刷新，稍后刷新页面即可。', 'info'));
  });
  const saveStep = (step: Step, done: boolean, note = notes[step.id] || '') => task('正在保存进度…', async () => {
    if (!experiment) return;
    const data = await api<Experiment>(`/experiments/${experiment.id}/steps/${step.id}`, { method: 'PATCH', ...json({ done, note }) });
    setExperiment(data);
    setNotice(done ? '步骤已完成，进度已保存。' : '步骤记录已保存。');
  });
  const send = () => task(mode === 'revision' ? '正在生成调整建议…' : '正在回答…', async () => {
    if (!experiment || !question.trim()) throw new Error(mode === 'revision' ? '请写下想调整的内容' : '请输入问题');
    const result = await api<MessageResponse | RevisionResponse>(`/experiments/${experiment.id}/messages`, {
      method: 'POST', ...json({ kind: mode, question: question.trim(), stepId, replyToMessageId }),
    });
    await fetchExperiment(experiment.id);
    setAssistantDraft(emptyAssistantDraft);
    if (mode === 'revision') {
      navigate(experimentPath(experiment.id, 'versions'));
      setNotice('调整建议已生成，确认后生效。');
      return;
    }
    navigate(experimentPath(experiment.id, 'assistant', (result as MessageResponse).id));
  });
  const applyRevision = (revisionId: string) => task('正在更新方案…', async () => {
    if (!experiment) return;
    const data = await api<Experiment>(`/experiments/${experiment.id}/revisions/${revisionId}/apply`, { method: 'POST' });
    setExperiment(data);
    navigate(experimentPath(experiment.id, 'plan'));
    setNotice('方案已更新。');
  });
  const finish = () => {
    if (!experiment) return;
    setConfirmation({ title: '结束本次实验？', description: '结束后将根据已保存的记录生成总结，实验会变为只读。请确认需要的步骤记录都已保存。', label: '结束并生成总结', onConfirm: () => { void task('正在根据记录生成实验总结…', async () => {
      await api(`/experiments/${experiment.id}/finish`, { method: 'POST' });
      await fetchExperiment(experiment.id); await refreshList();
    }); } });
  };
  const deleteExperiment = (id: string, name: string) => {
    setConfirmation({ title: '删除这个实验？', description: `「${name}」的方案、进度、问答和分析记录将永久删除。未被其他实验使用的手册也会一并删除。`, label: '确认删除', danger: true, onConfirm: () => { void task('正在删除实验…', async () => {
      const result = await api<{ ok: boolean; manualDeleted: boolean }>(`/experiments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (experiment?.id === id) {
        setExperiment(null); setNotes({});
        localStorage.removeItem('labmate.activeExperiment');
        navigate('/');
      }
      await refreshList();
      setNotice(result.manualDeleted ? '实验和手册已删除。' : '实验已删除。');
    }); } });
  };
  const deleteManual = (manual: Manual) => {
    setConfirmation({ title: '删除这份手册？', description: `「${manual.name}」将永久删除。`, label: '删除手册', danger: true, onConfirm: () => { void task('正在删除手册…', async () => {
      await api(`/manuals/${encodeURIComponent(manual.id)}`, { method: 'DELETE' });
      await refreshList();
      setNotice('手册已删除。');
    }); } });
  };
  const askStep = (step: Step, index: number) => {
    if (!experiment) return;
    setAssistantDraft({ mode: 'question', question: `关于步骤 ${index + 1}「${step.title}」：`, stepId: step.id });
    navigate(experimentPath(experiment.id, 'assistant'));
  };
  const openAssistant = (nextMode: 'question' | 'revision', text: string) => {
    if (!experiment) return;
    setAssistantDraft({ mode: nextMode, question: text });
    navigate(experimentPath(experiment.id, 'assistant'));
  };

  const activeExperiment = routeExperimentId && experiment?.id === routeExperimentId ? experiment : null;
  const done = activeExperiment?.plan.steps.filter(step => activeExperiment.progress[step.id]?.done).length || 0;
  const total = activeExperiment?.plan.steps.length || 0;
  const pageLabel = route.page === 'home' ? '' : pageTitles[route.page];
  const showWorkspaceHead = Boolean(activeExperiment && !routeDetailId);
  const manualMatchesTitle = activeExperiment?.manualName.replace(/\.(pdf|docx)$/i, '') === activeExperiment?.title;

  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={goHome} disabled={Boolean(busy)}><span className="brand-mark">L<span>✦</span></span><span><strong>LabMate</strong><small>智能实验助教</small></span></button>
      <div className="sidebar-label">工作台</div>
      <a className={`side-link ${route.page === 'home' ? 'active' : ''}`} href="#/" aria-current={route.page === 'home' ? 'page' : undefined} onClick={event => { event.preventDefault(); if (!busy) goHome(); }}><Icon name="home" /> 实验首页</a>
      {activeExperiment && <>
        <div className="sidebar-label space">当前实验</div>
        {(['plan', 'assistant', 'code', 'versions', 'review'] as const).map(page => <a key={page} className={`side-link ${route.page === page ? 'active' : ''}`} href={`#${experimentPath(activeExperiment.id, page)}`} aria-current={route.page === page ? 'page' : undefined} onClick={event => { if (busy) event.preventDefault(); }}><Icon name={({ plan: 'plan', assistant: 'message', code: 'code', versions: 'history', review: 'review' } as Record<string, IconName>)[page]} /> {pageTitles[page]}</a>)}
      </>}
      <div className="sidebar-bottom"><div className="status-dot" /> 本地单人工作区 <small>实验数据保存在本机</small></div>
    </aside>
    <main className="main">
      <div className="topbar">
        <span className="breadcrumb">实验课程 / {route.page === 'home' ? '首页' : activeExperiment ? <>{activeExperiment.title}{pageLabel && <> <span className="dot-sep">/</span> {pageLabel}</>}</> : '正在读取实验…'}</span>
        <div className="topbar-right"><span className="local-label"><span className="status-dot" />本地工作区</span>{activeExperiment && <button className="text-button danger-text" onClick={() => deleteExperiment(activeExperiment.id, activeExperiment.title)} disabled={Boolean(busy)}>删除实验</button>}{route.page !== 'home' && <button className="text-button" onClick={goHome} disabled={Boolean(busy)}>返回首页</button>}</div>
      </div>
      {notice && <div className={`notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}><Icon name={notice.tone === 'success' ? 'check' : 'info'} /><span>{notice.message}</span><button className="icon-button" onClick={() => setNotice('')} aria-label="关闭提示"><Icon name="close" size={16} /></button></div>}
      {busy && <BusyStatus label={busy} />}

      {route.page === 'home' ? <HomeView experiments={list} manuals={manuals} loading={listLoading} busy={busy} file={file} manualId={manualId} title={title} environment={environment}
        courses={courses} courseIds={courseIds} coursesLoading={coursesLoading} task={task}
        onToggleCourse={(id, checked) => setCourseIds(current => checked
          ? [...new Set([...current, id])]
          : current.filter(courseId => courseId !== id))}
        onCourseImported={course => {
          setCourses(current => current.some(item => item.id === course.id) ? current.map(item => item.id === course.id ? course : item) : [...current, course]);
        }}
        onFile={selected => { setFile(selected); setManualId(''); if (selected) setTitle(selected.name.replace(/\.(pdf|docx)$/i, '').slice(0, 120)); }}
        onManual={manual => { setFile(null); setManualId(manual?.id || ''); if (manual) setTitle(manual.name.replace(/\.(pdf|docx)$/i, '').slice(0, 120)); }}
        onTitle={setTitle} onEnvironment={setEnvironment} onCreate={create} onOpen={openExperiment} onDelete={deleteExperiment} onDeleteManual={deleteManual} onError={message => setNotice(message, 'error')}
      /> : !activeExperiment ? <div className="content"><div className="panel page-loading"><span className="spinner" />{loadingExperiment ? '正在读取实验…' : '正在返回首页…'}</div></div> : <div className="content workspace">
        {showWorkspaceHead && <div className="workspace-head">
          <div>
            <h1 title={manualMatchesTitle ? activeExperiment.manualName : undefined}>{activeExperiment.title}</h1>
            <div className="workspace-meta">
              <span className={`pill${activeExperiment.status === 'finished' ? ' finished' : ''}`}>{activeExperiment.status === 'finished' ? '已完成' : '进行中'}</span>
              <span>方案 v{activeExperiment.currentVersion}</span>
              {!manualMatchesTitle && <span className="workspace-manual"><Icon name="file" size={13} />{activeExperiment.manualName}</span>}
            </div>
            {!!activeExperiment.courses?.length && <p>课程 {activeExperiment.courses.map(course => course.name).join('、')}</p>}
          </div>
          <div className="progress-box">
            <span>已完成 <strong>{done} / {total}</strong> 步</span>
            <div className="progress-track" role="progressbar" aria-label="实验完成进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? Math.round(done / total * 100) : 0}><div style={{ width: `${total ? done / total * 100 : 0}%` }} /></div>
          </div>
        </div>}
        {route.page === 'plan' && <PlanView key={`${activeExperiment.id}:${activeExperiment.currentVersion}`} experiment={activeExperiment} busy={busy} notes={notes} onNoteChange={(stepId, value) => setNotes(previous => ({ ...previous, [stepId]: value }))} onSaveStep={saveStep} onAskStep={askStep} onAskExperiment={() => openAssistant('question', '')} />}
        {route.page === 'assistant' && <AssistantView experiment={activeExperiment} busy={busy} mode={mode} question={question} onModeChange={mode => updateAssistantDraft({ mode })} onQuestionChange={question => updateAssistantDraft({ question })} onNewQuestion={() => setAssistantDraft(emptyAssistantDraft)} onSend={send} detailId={routeDetailId} />}
        {route.page === 'code' && <CodeWorkspace experiment={activeExperiment} busy={busy} task={task} draft={codeDraft} onDraftChange={updateCodeDraft} detailId={routeDetailId} onRefresh={async () => { await fetchExperiment(activeExperiment.id); }} onOpenAssistant={openAssistant} onNotice={message => setNotice(message, 'info')} />}
        {route.page === 'versions' && <VersionsView experiment={activeExperiment} busy={busy} onApplyRevision={applyRevision} detailId={routeDetailId} />}
        {route.page === 'review' && <ReviewView experiment={activeExperiment} busy={busy} done={done} total={total} onFinish={finish} />}
      </div>}
    </main>
    {confirmation && <ConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
