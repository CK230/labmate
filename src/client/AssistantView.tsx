import { useRef } from 'react';
import { date } from './api';
import { experimentPath, navigate } from './router';
import { CopyButton, CourseReferences, Icon, RichText } from './ui';
import type { Experiment } from './types';

type Props = {
  experiment: Experiment; busy: string; mode: 'question' | 'revision'; question: string;
  onModeChange: (mode: 'question' | 'revision') => void;
  onQuestionChange: (value: string) => void; onNewQuestion: () => void; onSend: () => void; detailId?: string;
};
const preview = (value: string) => value.replace(/\s+/g, ' ').trim();
const historyDate = (value: string) => new Date(value).toLocaleString('zh-CN', {
  hour: '2-digit', minute: '2-digit', year: 'numeric', month: 'numeric', day: 'numeric', hour12: false,
});
const questionLimit = 4000;

function QuestionList({ experiment, activeId, busy, onNew }: { experiment: Experiment; activeId?: string; busy: string; onNew: () => void }) {
  const ordered = [...experiment.messages].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <aside className="history-panel" aria-labelledby="question-history-heading">
    <div className="list-head">
      <h3 id="question-history-heading">提问记录</h3>
      {experiment.status === 'active' && <button className="text-button" onClick={onNew} disabled={Boolean(busy)}><Icon name="plus" size={14} />新提问</button>}
    </div>
    {ordered.length ? <div className="qa-list">{ordered.map(message => <a
      key={message.id} className={`qa-row ${activeId === message.id ? 'active' : ''}`}
      href={`#${experimentPath(experiment.id, 'assistant', message.id)}`}
      aria-current={activeId === message.id ? 'page' : undefined}
      aria-disabled={busy ? true : undefined} onClick={event => { if (busy) event.preventDefault(); }}
    >
      <span className="qa-body"><strong>{preview(message.question)}</strong><small><time dateTime={message.createdAt}>{historyDate(message.createdAt)}</time></small></span>
      <Icon name="chevron" size={14} />
    </a>)}</div> : <p className="muted history-empty">还没有提问</p>}
  </aside>;
}

export default function AssistantView({ experiment, busy, mode, question, onModeChange, onQuestionChange, onNewQuestion, onSend, detailId }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const message = detailId ? experiment.messages.find(item => item.id === detailId) : undefined;
  const active = experiment.status === 'active';
  const ready = active && !busy && Boolean(question.trim());
  const newQuestion = () => {
    onNewQuestion();
    navigate(experimentPath(experiment.id, 'assistant'));
    input.current?.focus();
  };
  if (detailId && !message) return <section className="detail-page">
    <a className="back-link" href={`#${experimentPath(experiment.id, 'assistant')}`}>← 返回提问</a>
    <div className="panel empty-state"><h2>找不到这条提问</h2></div>
  </section>;
  return <section className="assistant" aria-labelledby="assistant-heading">
    <div className="section-title"><h2 id="assistant-heading">提问与调整</h2></div>
    <div className="two-column assistant-layout">
      <div className="assistant-main">
        {message && <article className="qa-detail answer-card">
          <div className="question-bubble">
            <div className="message-meta"><span>你的提问</span><time dateTime={message.createdAt}>{date(message.createdAt)}</time></div>
            <h3>{message.question}</h3>
          </div>
          <div className="answer-content">
            <div className="answer-author"><span className="assistant-avatar">L</span><strong>LabMate</strong><CopyButton text={message.result.answer} label="复制回答" /></div>
            <RichText text={message.result.answer} />
            <CourseReferences references={message.result.courseReferences} />
          </div>
        </article>}
        {active ? <form className="panel ask-form" onSubmit={event => { event.preventDefault(); if (ready) onSend(); }} aria-busy={Boolean(busy)}>
          <div className="mode-tabs" role="group" aria-label="提问模式">
            {([['question', message ? '继续追问' : '提问'], ['revision', '调整方案']] as const).map(([key, label]) => <button
              type="button" key={key} className={mode === key ? 'selected' : ''} aria-pressed={mode === key} disabled={Boolean(busy)}
              onClick={() => { onModeChange(key); input.current?.focus(); }}
            >{label}</button>)}
          </div>
          <label className="visually-hidden" htmlFor="assistant-question">{mode === 'revision' ? '想调整的内容' : '你的问题'}</label>
          <textarea
            ref={input} id="assistant-question" className="composer-input" rows={3} maxLength={questionLimit}
            value={question} disabled={Boolean(busy)} onChange={event => onQuestionChange(event.target.value)}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (ready) onSend();
              }
            }}
            placeholder={mode === 'revision' ? '想调整哪一步？' : message ? '还有什么想问的？' : '实验中遇到了什么问题？'}
          />
          <div className="composer-footer">
            <span className="composer-meta">
              <span className="composer-shortcut"><kbd>⌘ / Ctrl</kbd> + <kbd>Enter</kbd> 发送</span>
              {question.length >= questionLimit - 400 && <small>{question.length} / {questionLimit}</small>}
            </span>
            <button className="button primary" type="submit" aria-keyshortcuts="Meta+Enter Control+Enter" disabled={!ready}>
              {busy ? <><span className="spinner" />{mode === 'revision' ? '正在生成…' : '正在回答…'}</> : <>{mode === 'revision' ? '生成调整建议' : '发送'}<Icon name="send" size={15} /></>}
            </button>
          </div>
        </form> : <p className="muted assistant-ended">实验已结束</p>}
      </div>
      <QuestionList experiment={experiment} activeId={message?.id} busy={busy} onNew={newQuestion} />
    </div>
  </section>;
}
