import { useState } from 'react';
import { experimentPath } from './router';
import { Icon, RichText } from './ui';
import type { Experiment, Step } from './types';

type Props = {
  experiment: Experiment; busy: string; notes: Record<string, string>;
  onNoteChange: (stepId: string, value: string) => void;
  onSaveStep: (step: Step, done: boolean, note?: string) => void;
  onAskStep: (step: Step, index: number) => void;
  onAskExperiment: () => void;
};

export default function PlanView({ experiment, busy, notes, onNoteChange, onSaveStep, onAskStep, onAskExperiment }: Props) {
  const active = experiment.status === 'active';
  const current = experiment.plan.steps.find(step => !experiment.progress[step.id]?.done);
  const [open, setOpen] = useState<Set<string>>(() => new Set([current?.id || experiment.plan.steps[0]?.id]));
  const toggle = (id: string) => setOpen(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const locate = (id: string) => {
    setOpen(previous => new Set([...previous, id]));
    window.requestAnimationFrame(() => document.getElementById(`step-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  return <div className="two-column plan-layout">
    <section>
      <div className="section-title"><h2>实验方案</h2><a className="tag link-tag" href={`#${experimentPath(experiment.id, 'versions')}`}>方案 v{experiment.currentVersion}<Icon name="chevron" size={12} /></a></div>
      <div className="goal-card"><small>实验目标</small><RichText text={experiment.plan.goal} /></div>
      <div className="step-list-toolbar"><span>{experiment.plan.steps.length} 个步骤</span>{current && <button className="text-button" onClick={() => locate(current.id)}>跳到未完成步骤<Icon name="down" size={13} /></button>}</div>
      <div className="step-list">{experiment.plan.steps.map((step, index) => {
        const done = Boolean(experiment.progress[step.id]?.done);
        const expanded = open.has(step.id);
        const savedNote = experiment.progress[step.id]?.note || '';
        const note = active ? notes[step.id] ?? savedNote : savedNote;
        const dirty = note !== savedNote;
        return <article key={step.id} id={`step-${step.id}`} className={`step-card ${done ? 'completed' : ''} ${current?.id === step.id && active ? 'current-step' : ''} ${expanded ? 'expanded' : ''}`}>
          <div className="step-card-header">
            <button className="check" role="checkbox" aria-checked={done} onClick={() => onSaveStep(step, !done)} disabled={Boolean(busy) || !active} aria-label={`${done ? '取消完成' : '标记完成'}：${step.title}`}>{done && <Icon name="check" size={14} />}</button>
            <button className="step-toggle" aria-expanded={expanded} aria-controls={`step-body-${step.id}`} onClick={() => toggle(step.id)}><span className="step-index">{String(index + 1).padStart(2, '0')}</span><h3>{step.title}</h3><span className={`step-state ${current?.id === step.id && active ? 'is-current' : ''}`}>{done ? '已完成' : current?.id === step.id && active ? '当前步骤' : '待完成'}</span><Icon name="down" size={16} className={expanded ? 'rotated' : ''} /></button>
          </div>
          <div className="step-body" id={`step-body-${step.id}`} hidden={!expanded}>
            <RichText text={step.instruction} />
            <div className="check-rule"><Icon name="check" size={16} /><div><strong>验收要求</strong><RichText text={step.check} /></div></div>
            {active ? <>
              <label className="field step-note-field"><span>执行记录 <small>{dirty ? '有未保存的修改' : note ? '已保存' : '选填'}</small></span><textarea rows={2} maxLength={2000} value={note} disabled={Boolean(busy)} onChange={event => onNoteChange(step.id, event.target.value)} placeholder="记录数据集选择、运行结果或报错，保存后供后续问答和总结参考…" /></label>
              <div className="step-footer"><button className="text-button" onClick={() => onAskStep(step, index)} disabled={Boolean(busy)}><Icon name="message" size={15} />对这一步提问</button><div><button className="button secondary small-button" onClick={() => onSaveStep(step, done)} disabled={Boolean(busy) || !dirty}>{dirty ? '保存记录' : '已保存'}</button>{!done && <button className="button primary small-button" onClick={() => onSaveStep(step, true)} disabled={Boolean(busy)}><Icon name="check" size={15} />标记完成</button>}</div></div>
            </> : note && <div className="saved-note"><small>执行记录</small><p>{note}</p></div>}
          </div>
        </article>;
      })}</div>
    </section>
    <aside className="context plan-context">
      <div className="panel slim step-directory"><h3>步骤导航 <span className="muted">{experiment.plan.steps.filter(step => experiment.progress[step.id]?.done).length}/{experiment.plan.steps.length}</span></h3><nav aria-label="步骤导航">{experiment.plan.steps.map((step, index) => <button key={step.id} className={current?.id === step.id ? 'current' : ''} onClick={() => locate(step.id)}><span className={experiment.progress[step.id]?.done ? 'done' : ''}>{experiment.progress[step.id]?.done ? <Icon name="check" size={12} /> : String(index + 1).padStart(2, '0')}</span><span>{step.title}</span></button>)}</nav></div>
      {[['开始前确认', experiment.plan.prerequisites], ['验收标准', experiment.plan.acceptanceCriteria], ['注意事项', experiment.plan.pitfalls]].map(([title, items], index) => <details className="panel slim context-disclosure" open={index === 0 ? true : undefined} key={title as string}><summary>{title as string}<Icon name="down" size={14} /></summary>{(items as string[]).length ? <ul>{(items as string[]).map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul> : <p className="muted">手册未单独列出，请按步骤要求执行。</p>}</details>)}
      <button className="button secondary full" onClick={onAskExperiment} disabled={Boolean(busy)}><Icon name="message" size={16} />向 LabMate 提问</button>
    </aside>
  </div>;
}
