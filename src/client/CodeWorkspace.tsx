import { useRef, useState } from 'react';
import { api, date, json } from './api';
import { experimentPath, navigate } from './router';
import type { CodeAnalysisRecord, CodeDraft, DirectoryListing, Experiment, ScanResult } from './types';
import { CopyButton, CourseReferences, Icon, Modal, RichText } from './ui';

type Task = (label: string, action: () => Promise<void>) => Promise<void>;

type Props = {
  experiment: Experiment;
  busy: string;
  task: Task;
  draft: CodeDraft;
  onDraftChange: (patch: Partial<CodeDraft>) => void;
  detailId?: string;
  onRefresh: () => Promise<void>;
  onOpenAssistant: (mode: 'question' | 'revision', question: string) => void;
  onNotice: (message: string) => void;
};

const MAX_SELECTED = 200;
const ANALYZING_LABEL = '正在分析代码…';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function severityClass(severity: string): string {
  return severity === '高' ? 'severity-high' : severity === '中' ? 'severity-mid' : 'severity-low';
}

function findingLocation(finding: CodeAnalysisRecord['result']['findings'][number]): string {
  if (finding.lineStart === null) return finding.file;
  const end = finding.lineEnd !== null && finding.lineEnd !== finding.lineStart ? `-${finding.lineEnd}` : '';
  return `${finding.file}:${finding.lineStart}${end}`;
}

function revisionPrompt(record: CodeAnalysisRecord): string {
  const findings = record.result.findings.slice(0, 5).map(finding => `${finding.file}：${finding.title}`).join('；');
  return `根据这次代码分析，调整后续实验步骤。\n我的问题：${record.question}\n分析结果：${record.result.answer || record.result.summary}\n主要问题：${findings || '分析未列出问题'}`;
}

const preview = (value: string, max = 84) => {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

function AnalysisHistory({ experiment, activeId }: { experiment: Experiment; activeId?: string }) {
  return <aside className="history-panel" aria-labelledby="analysis-history-heading">
    <div className="list-head"><h3 id="analysis-history-heading">分析记录</h3>{activeId && <a className="text-link" href={`#${experimentPath(experiment.id, 'code')}`}><Icon name="plus" size={14} />新建分析</a>}</div>
    {experiment.codeAnalyses.length ? <div className="qa-list">{experiment.codeAnalyses.map(record => <a key={record.id} className={`qa-row ${activeId === record.id ? 'active' : ''}`} href={`#${experimentPath(experiment.id, 'code', record.id)}`} aria-current={activeId === record.id ? 'page' : undefined}>
      <span className="qa-index"><Icon name="code" size={14} /></span>
      <span className="qa-body"><strong>{preview(record.question)}</strong><small>{date(record.createdAt)} · {record.result.findings.length} 个问题</small><span className="qa-answer">{preview(record.result.answer || record.result.summary, 68)}</span></span>
      <Icon name="chevron" size={13} />
    </a>)}</div> : <p className="muted history-empty">还没有分析记录</p>}
  </aside>;
}

function Findings({ findings }: { findings: CodeAnalysisRecord['result']['findings'] }) {
  if (!findings.length) return <div className="no-findings">这次分析没有列出代码问题。</div>;
  return <div className="finding-list">{findings.map((finding, index) => <div className="finding" key={`${finding.file}-${index}`}>
    <div className="finding-head"><span className={`severity ${severityClass(finding.severity)}`}>{finding.severity}</span><span className="finding-cat">{finding.category}</span><strong>{finding.title}</strong></div>
    <small>{findingLocation(finding)}</small>
    <p>{finding.detail}</p>
    <p className="finding-suggestion">建议：{finding.suggestion}</p>
  </div>)}</div>;
}

function AnalysisDetail({ experiment, record, onOpenAssistant, active }: { experiment: Experiment; record: CodeAnalysisRecord; onOpenAssistant: Props['onOpenAssistant']; active: boolean }) {
  const answer = record.result.answer || record.result.summary;
  const batchCount = record.files.batchCount || 0;
  return <div className="two-column code-layout detail-layout">
    <section className="detail-page">
      <a className="back-link" href={`#${experimentPath(experiment.id, 'code')}`}>← 返回代码分析</a>
      <div className="detail-head">
        <div><h2>分析结果</h2><p>{date(record.createdAt)} · {record.workspacePath}</p></div>
      </div>
      <div className="analysis-requirement"><small>你的问题</small><p>{record.question}</p></div>
      {answer && <div className="analysis-answer"><div className="answer-author"><strong>回答</strong><CopyButton text={answer} label="复制回答" /></div><RichText text={answer} /></div>}
      {record.result.summary && record.result.summary !== answer && <div className="detail-card analysis-summary"><strong>摘要</strong><p>{record.result.summary}</p></div>}
      <h3 className="subheading">代码问题 <span className="count-badge">{record.result.findings.length}</span></h3>
      <Findings findings={record.result.findings} />
      {record.result.planAlignment && <div className="detail-card"><strong>与方案的关系</strong><p>{record.result.planAlignment}</p></div>}
      <CourseReferences references={record.result.courseReferences} />
      <details className="analysis-scope" open><summary>本次分析的文件</summary>
        {batchCount > 0 && <p>共读取 {record.files.included.reduce((sum, file) => sum + file.chars, 0).toLocaleString()} 字符{batchCount > 1 ? `，分 ${batchCount} 批` : ''}。</p>}
        {record.files.scanTruncated && <p>扫描可能漏掉了一些代码文件。</p>}
        <p>已读取：{record.files.included.map(file => `${file.path}${file.truncated ? '（只读取部分内容）' : ''}`).join('、') || '无'}</p>
        {record.files.omitted.length > 0 && <p>未读取：{record.files.omitted.map(file => `${file.path}（${file.reason}）`).join('、')}</p>}
      </details>
      <div className="detail-actions">
        <button className="button secondary" onClick={() => onOpenAssistant('revision', revisionPrompt(record))} disabled={!active}>调整方案</button>
        <button className="button secondary" onClick={() => onOpenAssistant('question', `关于代码分析「${record.question}」：`)} disabled={!active}>继续追问</button>
      </div>
    </section>
    <AnalysisHistory experiment={experiment} activeId={record.id} />
  </div>;
}

export default function CodeWorkspace({ experiment, busy, task, draft, onDraftChange, detailId, onRefresh, onOpenAssistant, onNotice }: Props) {
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browse, setBrowse] = useState<DirectoryListing | null>(null);
  const [browseError, setBrowseError] = useState('');
  const [browseBusy, setBrowseBusy] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const browseRequest = useRef(0);
  const active = experiment.status === 'active';
  const { path, scan, selected, requirement, errorLog } = draft;

  if (detailId) {
    const record = experiment.codeAnalyses.find(item => item.id === detailId);
    if (!record) return <section className="detail-page"><a className="back-link" href={`#${experimentPath(experiment.id, 'code')}`}>← 返回代码分析</a><div className="panel empty-state"><h2>找不到这次分析</h2></div></section>;
    return <AnalysisDetail experiment={experiment} record={record} onOpenAssistant={onOpenAssistant} active={active} />;
  }

  const remember = (value: string) => {
    onDraftChange({ path: value });
    localStorage.setItem('labmate.workspacePath', value);
  };

  const loadDirectory = async (target?: string | null) => {
    const requestId = ++browseRequest.current;
    setBrowseBusy(true); setBrowseError('');
    try {
      const suffix = target && target.trim() ? `?path=${encodeURIComponent(target.trim())}` : '';
      const result = await api<DirectoryListing>(`/fs/directories${suffix}`);
      if (browseRequest.current === requestId) setBrowse(result);
    } catch (error) {
      if (browseRequest.current === requestId) setBrowseError(error instanceof Error ? error.message : String(error));
    } finally {
      if (browseRequest.current === requestId) setBrowseBusy(false);
    }
  };

  const openBrowser = () => {
    setBrowserOpen(true);
    setBrowse(null);
    void loadDirectory(path);
  };

  const scanFolder = () => task('正在查找代码文件…', async () => {
    if (!path.trim()) throw new Error('请选择项目文件夹');
    const data = await api<ScanResult>(`/experiments/${experiment.id}/workspace/scan`, { method: 'POST', ...json({ path: path.trim() }) });
    onDraftChange({ scan: data, selected: data.files.slice(0, MAX_SELECTED).map(file => file.path) });
    setFileFilter('');
    remember(data.root);
  });

  const analyze = () => task(ANALYZING_LABEL, async () => {
    if (!scan) throw new Error('请先扫描代码文件');
    if (!requirement.trim()) throw new Error('请输入你的问题');
    if (!selected.length) throw new Error('请至少选择一个代码文件');
    const record = await api<CodeAnalysisRecord>(`/experiments/${experiment.id}/code-analyses`, {
      method: 'POST',
      ...json({ path: scan.root, question: requirement.trim(), errorLog, files: selected }),
    });
    await onRefresh();
    onDraftChange({ requirement: '', errorLog: '' });
    navigate(experimentPath(experiment.id, 'code', record.id));
  });

  const toggleFile = (file: string) => {
    if (selected.includes(file)) {
      onDraftChange({ selected: selected.filter(item => item !== file) });
      return;
    }
    if (selected.length >= MAX_SELECTED) {
      onNotice(`一次最多选择 ${MAX_SELECTED} 个文件`);
      return;
    }
    onDraftChange({ selected: [...selected, file] });
  };

  const useFolder = () => {
    if (!browse) return;
    remember(browse.path);
    onDraftChange({ scan: null, selected: [] });
    setBrowserOpen(false);
  };

  const ready = active && !busy && Boolean(scan && selected.length && requirement.trim());
  const visibleFiles = scan?.files.filter(file => file.path.toLocaleLowerCase().includes(fileFilter.trim().toLocaleLowerCase())) || [];

  return <section className="code-workspace" aria-labelledby="code-workspace-heading">
    <div className="section-title"><h2 id="code-workspace-heading">代码分析</h2></div>
    <div className="two-column code-layout">
      <div className="panel code-setup">
        <div className="field">
          <span id="code-folder-label">项目文件夹</span>
          <div className="path-row">
            <input aria-labelledby="code-folder-label" maxLength={1000} value={path} disabled={!active || Boolean(busy)} onChange={event => onDraftChange({ path: event.target.value, scan: null, selected: [] })} placeholder="输入路径或点右侧浏览" />
            <button className="button secondary" onClick={openBrowser} disabled={!active || Boolean(busy)}><Icon name="folder" size={16} />浏览</button>
          </div>
        </div>
        <div className="code-actions">
          <button className="button secondary" onClick={scanFolder} disabled={!active || Boolean(busy) || !path.trim()}><Icon name="search" size={15} />{scan ? '重新扫描' : '扫描代码文件'}</button>
          {scan && <span className="scan-meta">找到 {scan.totalFiles} 个代码文件{scan.truncated ? '（可能还有文件未列出）' : ''}</span>}
        </div>
        {scan && <>
          <div className="file-list-head"><strong>已选 {selected.length} / {scan.files.length} 个文件</strong><div><button disabled={!active || Boolean(busy)} onClick={() => onDraftChange({ selected: scan.files.slice(0, MAX_SELECTED).map(file => file.path) })}>全选</button><button disabled={!active || Boolean(busy)} onClick={() => onDraftChange({ selected: [] })}>清空</button></div></div>
          <label className="search-field file-search"><Icon name="search" size={15} /><input aria-label="筛选代码文件" placeholder="按文件路径筛选…" value={fileFilter} onChange={event => setFileFilter(event.target.value)} />{fileFilter && <button className="icon-button" aria-label="清空文件筛选" onClick={() => setFileFilter('')}><Icon name="close" size={14} /></button>}</label>
          <div className="file-list">{visibleFiles.map(file => {
            const checked = selected.includes(file.path);
            return <label className={`file-row ${checked ? 'selected' : ''}`} key={file.path}>
              <input type="checkbox" checked={checked} onChange={() => toggleFile(file.path)} disabled={!active || Boolean(busy) || (!checked && selected.length >= MAX_SELECTED)} />
              <span className="file-path" title={file.path}>{file.path}</span>
              <span className="file-meta">{file.language} · {formatBytes(file.bytes)}</span>
            </label>;
          })}{!visibleFiles.length && <p className="empty-file-list">{scan.files.length ? '没有匹配的文件' : '没有找到代码文件'}</p>}</div>
        </>}
        <label className="field"><span>想弄清楚什么？ {requirement.length >= 3600 && <small>{requirement.length} / 4000</small>}</span><textarea rows={3} maxLength={4000} value={requirement} disabled={!active || Boolean(busy)} onChange={event => onDraftChange({ requirement: event.target.value })} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); if (ready) void analyze(); } }} placeholder="比如，这个函数为什么会报错？" /></label>
        <details className="advanced-input"><summary><Icon name="code" size={15} />报错日志<small>{errorLog ? '已添加' : '选填'}</small><Icon name="down" size={14} /></summary><label className="field"><span className="visually-hidden">报错日志</span><textarea className="code-input" rows={4} maxLength={20000} value={errorLog} disabled={!active || Boolean(busy)} onChange={event => onDraftChange({ errorLog: event.target.value })} placeholder="粘贴终端输出或报错信息" /></label></details>
        <button className="button primary full" onClick={analyze} disabled={!ready} aria-describedby="code-disclosure">{busy === ANALYZING_LABEL ? <><span className="spinner" />{ANALYZING_LABEL}</> : <>开始分析<Icon name="arrow" size={16} /></>}</button>
        <p id="code-disclosure" className="muted code-disclosure">所选文件、问题和报错日志会发给 DeepSeek 分析。</p>
      </div>
      <AnalysisHistory experiment={experiment} />
    </div>

    {browserOpen && <Modal title="选择项目文件夹" onClose={() => setBrowserOpen(false)}>
        <div className="browse-path">{browse?.path || '正在读取…'}</div>
        {browseBusy && <div className="busy-inline"><span className="spinner" />读取文件夹…</div>}
        {browseError && <p className="browse-error">{browseError}</p>}
        <div className="dir-list">
          <button className="dir-row" disabled={browseBusy} onClick={() => void loadDirectory(undefined)}><Icon name="home" size={15} />主目录</button>
          {browse?.parent && <button className="dir-row" disabled={browseBusy} onClick={() => void loadDirectory(browse?.parent)}>↰ 上一级</button>}
          {browse?.directories.map(directory => <button className="dir-row" key={directory.path} disabled={browseBusy} onClick={() => void loadDirectory(directory.path)}><Icon name="folder" size={15} />{directory.name}<Icon name="chevron" size={13} /></button>)}
          {browse && browse.directories.length === 0 && <p className="muted">没有可进入的子文件夹。</p>}
        </div>
        <button className="button primary full" onClick={useFolder} disabled={!browse || browseBusy}>使用当前文件夹</button>
    </Modal>}
  </section>;
}
