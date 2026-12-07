import { date } from './api';
import { experimentPath, navigate } from './router';
import type { Experiment, Plan } from './types';
import { CourseReferences } from './ui';

type Props = {
  experiment: Experiment;
  busy: string;
  onApplyRevision: (revisionId: string) => void;
  detailId?: string;
};

function PlanSections({ plan }: { plan: Plan }) {
  return <div className="version-plan">
    <div className="goal-card"><small>实验目标</small><p>{plan.goal}</p></div>
    <h3 className="subheading">实验步骤</h3>
    <div className="step-list">{plan.steps.map((step, index) => <article className="step-card version-step" key={step.id}>
      <div className="step-top"><span className="step-index">步骤 {String(index + 1).padStart(2, '0')}</span></div>
      <h3>{step.title}</h3>
      <p>{step.instruction}</p>
      <div className="check-rule"><strong>如何验收</strong><span>{step.check}</span></div>
    </article>)}</div>
    <div className="plan-facts">
      <div className="panel slim"><h3>前置条件</h3>{plan.prerequisites.length ? <ul>{plan.prerequisites.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">未列出。</p>}</div>
      <div className="panel slim"><h3>验收标准</h3>{plan.acceptanceCriteria.length ? <ul>{plan.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">未列出。</p>}</div>
      <div className="panel slim"><h3>常见陷阱</h3>{plan.pitfalls.length ? <ul>{plan.pitfalls.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">未列出。</p>}</div>
    </div>
  </div>;
}

export default function VersionsView({ experiment, busy, onApplyRevision, detailId }: Props) {
  if (detailId) {
    const version = experiment.versions.find(item => String(item.number) === detailId);
    if (!version) return <section className="detail-page"><a className="back-link" href={`#${experimentPath(experiment.id, 'versions')}`}>← 返回方案版本</a><div className="panel empty-state"><h2>找不到这个方案版本</h2><p>它可能已被删除，或链接不完整。</p></div></section>;
    const current = version.number === experiment.currentVersion;
    return <section className="detail-page version-detail">
      <a className="back-link" href={`#${experimentPath(experiment.id, 'versions')}`}>← 返回方案版本</a>
      <div className="detail-head">
        <div><h2>方案 v{version.number}</h2><p>{date(version.createdAt)}</p></div>
        {current ? <span className="pill">当前版本</span> : <button className="button secondary" onClick={() => navigate(experimentPath(experiment.id, 'plan'))}>查看当前方案 ↗</button>}
      </div>
      <div className="rationale-card"><small>版本说明</small><p>{version.rationale}</p></div>
      <PlanSections plan={version.plan} />
      <div className="detail-actions">
        <button className="button secondary" onClick={() => navigate(experimentPath(experiment.id, 'versions'))}>返回版本列表</button>
        {!current && <button className="button secondary" onClick={() => navigate(experimentPath(experiment.id, 'plan'))}>回到当前方案</button>}
      </div>
    </section>;
  }

  return <section className="versions">
    <div className="section-title"><h2>方案版本</h2><span className="tag">{experiment.versions.length} 个版本</span></div>
    {experiment.pending.length > 0 && <>
      <h3 className="subheading">待确认的调整</h3>
      {experiment.pending.map(revision => <article className="panel revision" key={revision.id}>
        <div className="revision-head"><span className="pill">v{revision.baseVersion} → v{revision.baseVersion + 1}</span><span>{date(revision.createdAt)}</span></div>
        <h3>{revision.rationale}</h3>
        <div className="compare">
          <div><strong>当前方案</strong><ol>{experiment.plan.steps.map(step => <li key={step.id}>{step.title}<small>{step.instruction}</small></li>)}</ol></div>
          <div><strong>调整后的方案</strong><ol>{revision.plan.steps.map(step => <li key={step.id}>{step.title}<small>{step.instruction}</small></li>)}</ol></div>
        </div>
        <CourseReferences references={revision.courseReferences} />
        <button className="button primary" onClick={() => onApplyRevision(revision.id)} disabled={Boolean(busy) || experiment.status !== 'active'}>确认应用此版本</button>
      </article>)}
    </>}
    <h3 className="subheading">全部版本</h3>
    <div className="version-list">{experiment.versions.map(version => <a className="version-row clickable" key={version.number} href={`#${experimentPath(experiment.id, 'versions', version.number)}`}>
      <div className="version-number">v{version.number}</div>
      <div><strong>{version.rationale}</strong><p>{version.plan.steps.length} 个步骤 · {date(version.createdAt)}</p><p className="version-preview">{version.plan.goal}</p></div>
      <div className="version-row-side">{version.number === experiment.currentVersion ? <span className="pill">当前版本</span> : null}<span className="arrow">↗</span></div>
    </a>)}</div>
  </section>;
}
