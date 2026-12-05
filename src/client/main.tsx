import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Step = { id: string; title: string; instruction: string; check: string; sourceChunkIds: string[] };
type Plan = { goal: string; prerequisites: string[]; steps: Step[]; acceptanceCriteria: string[]; pitfalls: string[] };
type Source = { id?: string; locator: string; content: string };
type Answer = { answer: string; suggestedActions: string[]; referenceChunkIds: string[]; inference: string; errorCategory: string | null; sources: Source[] };
type Message = { id: string; kind: string; question: string; code: string; errorLog: string; result: Answer; createdAt: string };
type Revision = { id: string; baseVersion: number; rationale: string; plan: Plan; createdAt: string };
type Report = { completed: number; total: number; errorCounts: Record<string, number>; summary: string; strengths: string[]; weaknesses: string[]; suggestions: string[]; versions: { number: number; rationale: string }[] };
type Experiment = {
  id: string; title: string; manualId: string; manualName: string; environment: string; status: string;
  currentVersion: number; plan: Plan; progress: Record<string, { done: boolean; note: string }>;
  messages: Message[]; versions: { number: number; rationale: string; plan: Plan; createdAt: string }[];
  pending: Revision[]; report: Report | null; sourceMap: Record<string, Source>;
};
type Listed = { id: string; title: string; status: string; updated_at: string; manual_name: string };
type Manual = { id: string; name: string };
type Tab = 'plan' | 'assistant' | 'versions' | 'review';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data as T;
}
const json = (value: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });

function App() {
  const [list, setList] = useState<Listed[]>([]);
  const [manuals, setManuals] = useState<Manual[]>([]);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [tab, setTab] = useState<Tab>('plan');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [manualId, setManualId] = useState('');
  const [title, setTitle] = useState('');
  const [environment, setEnvironment] = useState('');
  const [mode, setMode] = useState<'question' | 'debug' | 'revision'>('question');
  const [question, setQuestion] = useState('');
  const [code, setCode] = useState('');
  const [errorLog, setErrorLog] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const refreshList = async () => {
    const [experiments, savedManuals] = await Promise.all([api<Listed[]>('/experiments'), api<Manual[]>('/manuals')]);
    setList(experiments); setManuals(savedManuals);
  };
  const open = async (id: string) => {
    const data = await api<Experiment>(`/experiments/${id}`);
    setExperiment(data); setNotes(Object.fromEntries(Object.entries(data.progress).map(([key, value]) => [key, value.note])));
    localStorage.setItem('labmate.activeExperiment', id);
    setNotice(''); setTab('plan');
  };
  useEffect(() => {
    refreshList().then(() => {
      const saved = localStorage.getItem('labmate.activeExperiment');
      if (saved) open(saved).catch(() => localStorage.removeItem('labmate.activeExperiment'));
    }).catch(error => setNotice(error.message));
  }, []);
  const task = async (label: string, action: () => Promise<void>) => {
    setBusy(label); setNotice('');
    try { await action(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(''); }
  };

  const upload = () => task('正在解析并建立向量索引…', async () => {
    if (!file) throw new Error('请先选择手册文件');
    const form = new FormData(); form.append('file', file);
    const result = await api<{ id: string; name: string }>('/manuals', { method: 'POST', body: form });
    setManualId(result.id); setTitle(result.name.replace(/\.(pdf|docx)$/i, ''));
    await refreshList(); setNotice('手册已导入并建立向量索引，可以创建实验。');
  });
  const create = () => task('正在根据手册生成实验方案…', async () => {
    if (!manualId) throw new Error('请先上传或选择手册');
    const data = await api<Experiment>('/experiments', { method: 'POST', ...json({ manualId, title: title.trim() || '未命名实验', environment }) });
    setFile(null); setManualId(''); setTitle(''); setEnvironment('');
    if (fileInput.current) fileInput.current.value = '';
    await refreshList(); await open(data.id);
  });
  const saveStep = (step: Step, done: boolean, note = notes[step.id] || '') => task('正在保存进度…', async () => {
    if (!experiment) return;
    const data = await api<Experiment>(`/experiments/${experiment.id}/steps/${step.id}`, { method: 'PATCH', ...json({ done, note }) });
    setExperiment(data);
  });
  const send = () => task(mode === 'revision' ? '正在生成修订方案…' : '正在检索手册并分析…', async () => {
    if (!experiment || !question.trim()) throw new Error('请输入问题或修改原因');
    await api(`/experiments/${experiment.id}/messages`, { method: 'POST', ...json({ kind: mode, question: question.trim(), code, errorLog }) });
    const data = await api<Experiment>(`/experiments/${experiment.id}`);
    setExperiment(data); setQuestion(''); setCode(''); setErrorLog('');
    if (mode === 'revision') setTab('versions');
  });
  const applyRevision = (revisionId: string) => task('正在应用方案修订…', async () => {
    if (!experiment) return;
    const data = await api<Experiment>(`/experiments/${experiment.id}/revisions/${revisionId}/apply`, { method: 'POST' });
    setExperiment(data); setTab('plan');
  });
  const finish = () => task('正在根据实际记录生成复盘…', async () => {
    if (!experiment) return;
    await api(`/experiments/${experiment.id}/finish`, { method: 'POST' });
    const data = await api<Experiment>(`/experiments/${experiment.id}`);
    setExperiment(data); await refreshList();
  });
  const deleteExperiment = (id: string, name: string) => {
    if (!window.confirm(`确定删除实验「${name}」吗？\n该实验的方案、进度、问答和复盘将永久删除。`)) return;
    task('正在删除实验…', async () => {
      await api(`/experiments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (experiment?.id === id) { setExperiment(null); setNotes({}); }
      if (localStorage.getItem('labmate.activeExperiment') === id) localStorage.removeItem('labmate.activeExperiment');
      await refreshList();
      setNotice('实验已删除，手册仍可用于新实验。');
    });
  };
  const reset = () => { setExperiment(null); localStorage.removeItem('labmate.activeExperiment'); setNotice(''); refreshList().catch(error => setNotice(error.message)); };
  const done = experiment?.plan.steps.filter(step => experiment.progress[step.id]?.done).length || 0;
  const total = experiment?.plan.steps.length || 0;

  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={reset}><span className="brand-mark">L<span>✦</span></span><span><strong>LabMate</strong><small>智能实验助教</small></span></button>
      <div className="sidebar-label">工作台</div>
      <button className={`side-link ${!experiment ? 'active' : ''}`} onClick={reset}><span>⌂</span> 实验首页</button>
      {experiment && <><div className="sidebar-label space">当前实验</div>
        {([['plan', '◫', '实验方案'], ['assistant', '✧', '答疑与排错'], ['versions', '▤', '方案版本'], ['review', '◷', '实验复盘']] as const).map(([key, icon, label]) => <button key={key} className={`side-link ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}><span>{icon}</span> {label}</button>)}
      </>}
      <div className="sidebar-bottom"><div className="status-dot" /> 本地单人工作区 <small>实验数据保存在本机</small></div>
    </aside>
    <main className="main">
      <div className="topbar"><span>实验课程 / {experiment ? experiment.title : '首页'}</span><div className="topbar-right"><span className="tag">MVP</span>{experiment && <><button className="text-button danger-text" onClick={() => deleteExperiment(experiment.id, experiment.title)} disabled={Boolean(busy)}>删除实验</button><button className="text-button" onClick={reset}>返回首页</button></>}</div></div>
      {notice && <div className="notice" role="alert"><span>{notice}</span><button onClick={() => setNotice('')}>×</button></div>}
      {busy && <div className="busy"><span className="spinner" />{busy}</div>}
      {!experiment ? <div className="home content">
        <div className="hero"><span className="eyebrow">LABMATE · 实验工作台</span><h1>从实验手册到<br /><em>清晰的每一步</em></h1><p>上传课程实验手册，生成可执行方案。遇到疑问或报错时，结合手册依据获得帮助，并在结束后复盘整个过程。</p></div>
        <div className="home-grid"><section className="panel setup"><div className="section-head"><span className="step-num">01</span><div><h2>开始一个实验</h2><p>上传可复制文字的 PDF 或 Word 手册</p></div></div>
          <label className="upload-zone"><input ref={fileInput} type="file" accept=".pdf,.docx" onChange={event => setFile(event.target.files?.[0] || null)} /><span className="upload-icon">↑</span><strong>{file ? file.name : '选择实验手册'}</strong><small>PDF / DOCX，最大 10 MB</small></label>
          <button className="button secondary full" onClick={upload} disabled={Boolean(busy) || !file}>上传并建立向量索引</button>
          {manuals.length > 0 && <label className="field"><span>或使用已上传手册</span><select value={manualId} onChange={event => { setManualId(event.target.value); const selected = manuals.find(item => item.id === event.target.value); if (selected) setTitle(selected.name.replace(/\.(pdf|docx)$/i, '')); }}><option value="">请选择</option>{manuals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          <label className="field"><span>实验名称</span><input value={title} onChange={event => setTitle(event.target.value)} placeholder="例如：ROS2 传感器实验" /></label>
          <label className="field"><span>当前环境与基础</span><textarea value={environment} onChange={event => setEnvironment(event.target.value)} placeholder="例如：macOS、Python 3.11、已完成前置安装……" rows={3} /></label>
          <button className="button primary full" onClick={create} disabled={Boolean(busy) || !manualId}>生成实验方案 <span>↗</span></button>
        </section><section className="panel recent"><div className="section-head"><span className="step-num">02</span><div><h2>继续已有实验</h2><p>进度、问答和方案版本会持续保存</p></div></div>
          {list.length ? <div className="experiment-list">{list.map(item => <div key={item.id} className="experiment-row"><button className="experiment-open" onClick={() => open(item.id).catch(error => setNotice(error.message))} disabled={Boolean(busy)}><span className="experiment-icon">◫</span><span className="experiment-name"><strong>{item.title}</strong><small>{item.manual_name} · {date(item.updated_at)}</small></span><span className={`pill ${item.status === 'finished' ? 'finished' : ''}`}>{item.status === 'finished' ? '已完成' : '进行中'}</span><span className="arrow">↗</span></button><button className="experiment-delete" onClick={() => deleteExperiment(item.id, item.title)} disabled={Boolean(busy)} aria-label={`删除实验：${item.title}`}>删除</button></div>)}</div> : <div className="empty"><span>◇</span><strong>还没有实验记录</strong><p>从左侧上传手册，开始第一个实验。</p></div>}
        </section></div>
      </div> : <div className="content workspace">
        <div className="workspace-head"><div><span className="eyebrow">EXPERIMENT WORKSPACE</span><h1>{experiment.title}</h1><p>{experiment.manualName} <span className="dot-sep">·</span> 方案 v{experiment.currentVersion} <span className="dot-sep">·</span> {experiment.status === 'finished' ? '已完成' : '进行中'}</p></div><div className="progress-box"><span>{done} / {total} 步完成</span><div className="progress-track"><div style={{ width: `${total ? done / total * 100 : 0}%` }} /></div><small>{total ? Math.round(done / total * 100) : 0}%</small></div></div>
        {tab === 'plan' && <div className="two-column"><section><div className="section-title"><div><span className="eyebrow">CURRENT PLAN</span><h2>实验方案</h2></div><span className="tag">v{experiment.currentVersion}</span></div><div className="goal-card"><small>实验目标</small><p>{experiment.plan.goal}</p></div>
          <div className="step-list">{experiment.plan.steps.map((step, index) => <article key={step.id} className={`step-card ${experiment.progress[step.id]?.done ? 'completed' : ''}`}><div className="step-top"><button className="check" onClick={() => saveStep(step, !experiment.progress[step.id]?.done)} disabled={Boolean(busy) || experiment.status !== 'active'} aria-label={`标记${step.title}完成状态`}>{experiment.progress[step.id]?.done ? '✓' : ''}</button><span className="step-index">步骤 {String(index + 1).padStart(2, '0')}</span><span className="step-state">{experiment.progress[step.id]?.done ? '已完成' : '待完成'}</span></div><h3>{step.title}</h3><p>{step.instruction}</p><div className="check-rule"><strong>如何验收</strong><span>{step.check}</span></div><div className="source-line">{step.sourceChunkIds.length ? step.sourceChunkIds.map(sourceId => <details key={sourceId}><summary>↗ {experiment.sourceMap[sourceId]?.locator || '手册出处'}</summary><p>{experiment.sourceMap[sourceId]?.content || '原文片段不可用'}</p></details>) : <span>AI 建议 · 请核对手册</span>}</div>{experiment.status === 'active' && <><button className="step-question" onClick={() => { setMode('question'); setQuestion(`关于步骤 ${index + 1}「${step.title}」：`); setTab('assistant'); }}>对这一步提问 ↗</button><div className="step-note"><input value={notes[step.id] || ''} onChange={event => setNotes({ ...notes, [step.id]: event.target.value })} placeholder="记录执行结果或遇到的问题…" /><button onClick={() => saveStep(step, Boolean(experiment.progress[step.id]?.done))} disabled={Boolean(busy)}>保存</button></div></>}</article>)}</div>
        </section><aside className="context"><div className="panel slim"><h3>开始前确认</h3>{experiment.plan.prerequisites.length ? <ul>{experiment.plan.prerequisites.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">手册未列出明确前置条件。</p>}</div><div className="panel slim"><h3>验收标准</h3>{experiment.plan.acceptanceCriteria.length ? <ul>{experiment.plan.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">请按各步骤的验收方式检查。</p>}</div><div className="panel slim"><h3>常见陷阱</h3>{experiment.plan.pitfalls.length ? <ul>{experiment.plan.pitfalls.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">手册未列出。</p>}</div><button className="button secondary full" onClick={() => setTab('assistant')}>向 LabMate 提问 ↗</button></aside></div>}
        {tab === 'assistant' && <div className="two-column assistant-layout"><section><div className="section-title"><div><span className="eyebrow">ASK LABMATE</span><h2>答疑与排错</h2></div></div><div className="mode-tabs">{([['question', '提问'], ['debug', '分析报错'], ['revision', '调整方案']] as const).map(([key, label]) => <button key={key} className={mode === key ? 'selected' : ''} onClick={() => setMode(key)}>{label}</button>)}</div><div className="panel ask-form"><label className="field"><span>{mode === 'revision' ? '为什么需要调整方案？' : mode === 'debug' ? '遇到了什么问题？' : '你想了解什么？'}</span><textarea rows={4} value={question} onChange={event => setQuestion(event.target.value)} placeholder={mode === 'revision' ? '例如：当前系统无法使用手册里的安装命令，请调整后续步骤' : '描述你当前的步骤和疑问…'} /></label>{mode === 'debug' && <><label className="field"><span>代码片段（可选）</span><textarea className="code-input" rows={6} value={code} onChange={event => setCode(event.target.value)} placeholder="粘贴相关代码；系统只分析，不会运行" /></label><label className="field"><span>报错日志（可选）</span><textarea className="code-input" rows={5} value={errorLog} onChange={event => setErrorLog(event.target.value)} placeholder="粘贴终端输出或错误信息" /></label></>}<button className="button primary" onClick={send} disabled={Boolean(busy) || experiment.status !== 'active'}>{mode === 'revision' ? '生成待确认修订' : '获取回答'} <span>↗</span></button></div><div className="hint">回答中的“手册依据”可展开查看原文；没有原文支持的内容会标为 AI 推断。</div></section><aside className="conversation"><h3>对话记录 <span>{experiment.messages.length}</span></h3>{experiment.messages.length ? [...experiment.messages].reverse().map(message => <article className="message-card" key={message.id}><div className="message-meta"><span className="pill">{message.kind === 'debug' ? '报错分析' : '问题解答'}</span><time>{date(message.createdAt)}</time></div><h4>{message.question}</h4>{message.code && <details><summary>查看提交的代码</summary><pre>{message.code}</pre></details>}{message.errorLog && <details><summary>查看报错日志</summary><pre>{message.errorLog}</pre></details>}<p>{message.result.answer}</p>{message.result.errorCategory && <div className="category">错误类型：{message.result.errorCategory}</div>}{message.result.suggestedActions.length > 0 && <div className="answer-section"><strong>建议操作</strong><ol>{message.result.suggestedActions.map((item, index) => <li key={index}>{item}</li>)}</ol></div>}{message.result.sources.length > 0 && <div className="answer-section"><strong>手册依据</strong>{message.result.sources.map((source, index) => <details key={index}><summary>{source.locator}</summary><p>{source.content}</p></details>)}</div>}{message.result.inference && <div className="inference"><strong>AI 推断</strong><p>{message.result.inference}</p></div>}</article>) : <div className="empty small"><span>✧</span><strong>还没有提问</strong><p>选择一种方式，开始和 LabMate 交流。</p></div>}</aside></div>}
        {tab === 'versions' && <section className="versions"><div className="section-title"><div><span className="eyebrow">PLAN HISTORY</span><h2>方案版本</h2></div></div>{experiment.pending.length > 0 && <><h3 className="subheading">待确认修订</h3>{experiment.pending.map(revision => <article className="panel revision" key={revision.id}><div className="revision-head"><span className="pill">v{revision.baseVersion} → v{revision.baseVersion + 1}</span><span>{date(revision.createdAt)}</span></div><h3>{revision.rationale}</h3><div className="compare"><div><strong>当前方案</strong><ol>{experiment.plan.steps.map(step => <li key={step.id}>{step.title}<small>{step.instruction}</small></li>)}</ol></div><div><strong>修订方案</strong><ol>{revision.plan.steps.map(step => <li key={step.id}>{step.title}<small>{step.instruction}</small></li>)}</ol></div></div><button className="button primary" onClick={() => applyRevision(revision.id)} disabled={Boolean(busy) || experiment.status !== 'active'}>确认应用此版本</button></article>)}</>}{experiment.versions.map(version => <article className="version-row" key={version.number}><div className="version-number">v{version.number}</div><div><strong>{version.rationale}</strong><p>{version.plan.steps.length} 个步骤 · {date(version.createdAt)}</p><details><summary>查看此版本步骤</summary><ol>{version.plan.steps.map(step => <li key={step.id}>{step.title}：{step.instruction}</li>)}</ol></details></div>{version.number === experiment.currentVersion && <span className="pill">当前版本</span>}</article>)}</section>}
        {tab === 'review' && <section className="review"><div className="section-title"><div><span className="eyebrow">EXPERIMENT REVIEW</span><h2>实验复盘</h2></div></div>{!experiment.report ? <div className="panel review-start"><div className="review-symbol">◷</div><h3>完成实验后，回顾整个过程</h3><p>LabMate 将汇总已保存的步骤进度、提问与报错，以及方案修改记录，形成过程性反馈。</p><div className="review-facts"><span><strong>{done}</strong> / {total} 步已完成</span><span><strong>{experiment.messages.length}</strong> 条问答记录</span><span><strong>{experiment.versions.length}</strong> 个方案版本</span></div><button className="button primary" onClick={finish} disabled={Boolean(busy)}>结束实验并生成复盘 ↗</button><small>结束后实验将只读，请先保存需要补充的步骤记录。</small></div> : <div className="report"><div className="report-hero"><span className="eyebrow">REVIEW REPORT</span><h3>{experiment.report.summary}</h3><div className="report-stats"><div><strong>{experiment.report.completed}/{experiment.report.total}</strong><span>完成步骤</span></div><div><strong>{experiment.messages.filter(item => item.kind === 'debug').length}</strong><span>排错记录</span></div><div><strong>{experiment.report.versions.length}</strong><span>方案版本</span></div></div></div><div className="report-grid"><div className="panel"><h3>做得好的地方</h3><ul>{experiment.report.strengths.length ? experiment.report.strengths.map((item, index) => <li key={index}>{item}</li>) : <li>记录不足，暂无明确结论。</li>}</ul></div><div className="panel"><h3>需要巩固</h3><ul>{experiment.report.weaknesses.length ? experiment.report.weaknesses.map((item, index) => <li key={index}>{item}</li>) : <li>现有记录未显示明确薄弱点。</li>}</ul></div><div className="panel"><h3>后续建议</h3><ul>{experiment.report.suggestions.length ? experiment.report.suggestions.map((item, index) => <li key={index}>{item}</li>) : <li>复查未完成的验收项。</li>}</ul></div><div className="panel"><h3>错误分类</h3><div className="error-counts">{Object.entries(experiment.report.errorCounts).map(([name, count]) => <div key={name}><span>{name}</span><strong>{count}</strong></div>)}</div></div></div></div>}</section>}
      </div>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
