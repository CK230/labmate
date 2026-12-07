import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { CourseReference } from './types';

const paths = {
  home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  plan: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  message: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8Z',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  history: 'M3 11a9 9 0 1 1 2.6 7M3 4v7h7m2-4v5l3 2',
  review: 'M9 3H5v18h14V3h-4M9 2h6v4H9Zm-1 9h8m-8 5h5',
  file: 'M14 2H5v20h14V7Zm0 0v6h5M8 13h8m-8 4h5',
  upload: 'M12 16V3m-5 5 5-5 5 5M3 15v6h18v-6',
  plus: 'M12 5v14M5 12h14',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  check: 'm5 12 4 4L19 6',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  close: 'm6 6 12 12M6 18 18 6',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  folder: 'M3 5h6l2 3h10v12H3Z',
  copy: 'M9 9h12v12H9ZM15 9V3H3v12h6',
  clock: 'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  info: 'M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  send: 'm22 2-7 20-4-9-9-4Zm0 0L11 13',
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 18, className = '' }: { name: IconName; size?: number; className?: string }) {
  return <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Modal({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-dialog-focus]')?.focus();
    return () => { dialog.close(); if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={ref} className={`app-dialog ${className}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
  }}>
    <div className="modal-head"><h2 id={titleId}>{title}</h2><button className="icon-button" onClick={onClose} aria-label="关闭弹窗"><Icon name="close" /></button></div>
    {children}
  </dialog>;
}

export type Confirmation = { title: string; description: string; label: string; danger?: boolean; onConfirm: () => void };
export function ConfirmDialog({ request, onClose }: { request: Confirmation; onClose: () => void }) {
  return <Modal title={request.title} onClose={onClose} className="confirm-dialog">
    <div className={`dialog-symbol ${request.danger ? 'danger' : ''}`}><Icon name={request.danger ? 'trash' : 'review'} size={24} /></div>
    <p className="dialog-description">{request.description}</p>
    <div className="dialog-actions"><button className="button secondary" onClick={onClose} data-dialog-focus>取消</button><button className={`button ${request.danger ? 'destructive' : 'primary'}`} onClick={() => { onClose(); request.onConfirm(); }}>{request.label}</button></div>
  </Modal>;
}

export function BusyStatus({ label }: { label: string }) {
  const [started] = useState(Date.now);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(interval);
  }, [started]);
  return <div className="busy" role="status"><span className="spinner" /><span>{label}</span>{seconds >= 5 && <small>已等待 {seconds} 秒{seconds >= 20 ? '，内容较多时需要更长时间' : ''}</small>}</div>;
}

export function CourseReferences({ references }: { references?: CourseReference[] }) {
  if (!references?.length) return null;
  return <details className="course-references">
    <summary>本次检索到的课程资料 <span>{references.length} 条</span></summary>
    <ul>{references.map(reference => <li key={`${reference.courseId}/${reference.cardId}`}>
      <strong>{reference.title}</strong>
      <small>{reference.courseName} · {reference.source || 'LabMate 内置课程知识'}</small>
      <p>{reference.content}</p>
    </li>)}</ul>
  </details>;
}

export function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setState(''), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);
  return <button className="copy-button" aria-label={state || label} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setState('已复制'); } catch { setState('复制失败，请手动选择'); }
  }}><Icon name={state === '已复制' ? 'check' : 'copy'} size={14} /><span aria-live="polite">{state || label}</span></button>;
}

const inline = (text: string): ReactNode => text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, index) => part.startsWith('`') && part.endsWith('`')
  ? <code key={index}>{part.slice(1, -1)}</code> : part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part);

// Render a small, safe Markdown subset. Model output always remains text;
// no HTML, scripts, or untrusted URLs are inserted into the document.
export function RichText({ text }: { text: string }) {
  const blocks = text.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/g);
  return <div className="rich-text">{blocks.map((block, blockIndex) => {
    if (block.startsWith('```')) {
      const newline = block.indexOf('\n');
      const language = block.slice(3, newline).trim();
      const code = block.slice(newline + 1).replace(/```$/, '').replace(/\n$/, '');
      return <div className="code-block" key={blockIndex}><div className="code-block-head"><span>{language || '代码'}</span><CopyButton text={code} label="复制代码" /></div><pre><code>{code}</code></pre></div>;
    }
    return <Fragment key={blockIndex}>{block.split(/\n\s*\n/).filter(part => part.trim()).map((paragraph, index) => {
      const lines = paragraph.trim().split('\n');
      if (lines.every(line => /^\s*[-*]\s+/.test(line))) return <ul key={index}>{lines.map((line, row) => <li key={row}>{inline(line.replace(/^\s*[-*]\s+/, ''))}</li>)}</ul>;
      if (lines.every(line => /^\s*\d+[.)、]\s*/.test(line))) return <ol key={index}>{lines.map((line, row) => <li key={row}>{inline(line.replace(/^\s*\d+[.)、]\s*/, ''))}</li>)}</ol>;
      return <div key={index}>{lines.map((line, row) => /^#{1,6}\s/.test(line) ? <h3 key={row}>{inline(line.replace(/^#{1,6}\s+/, ''))}</h3> : <p key={row}>{inline(line)}</p>)}</div>;
    })}</Fragment>;
  })}</div>;
}
