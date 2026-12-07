import type { Experiment } from './types';

type Props = {
  experiment: Experiment;
  busy: string;
  done: number;
  total: number;
  onFinish: () => void;
};

export default function ReviewView({ experiment, busy, done, total, onFinish }: Props) {
  const report = experiment.report;
  return <section className="review">
    <div className="section-title"><h2>实验总结</h2></div>
    {!report ? <div className="panel review-start">
      <p>总结会用到已保存的步骤记录、提问、方案版本和代码分析。</p>
      <div className="review-facts">
        <span><strong>{done}</strong> / {total} 步已完成</span>
        <span><strong>{experiment.messages.length}</strong> 条提问</span>
        <span><strong>{experiment.versions.length}</strong> 个方案版本</span>
        <span><strong>{experiment.codeAnalyses.length}</strong> 次代码分析</span>
      </div>
      <button className="button primary" onClick={onFinish} disabled={Boolean(busy)}>结束实验并生成总结 ↗</button>
      <small>结束后实验将只读，请先保存需要补充的步骤记录。</small>
    </div> : <div className="report">
      <div className="report-hero">
        <h3>{report.summary}</h3>
        <div className="report-stats">
          <div><strong>{report.completed}/{report.total}</strong><span>完成步骤</span></div>
          <div><strong>{experiment.messages.length}</strong><span>提问记录</span></div>
          <div><strong>{report.versions.length}</strong><span>方案版本</span></div>
          <div><strong>{experiment.codeAnalyses.length}</strong><span>代码分析</span></div>
        </div>
      </div>
      <div className="report-grid">
        <div className="panel"><h3>做得好的地方</h3><ul>{report.strengths.length ? report.strengths.map((item, index) => <li key={index}>{item}</li>) : <li>记录不足，暂无明确结论。</li>}</ul></div>
        <div className="panel"><h3>需要巩固</h3><ul>{report.weaknesses.length ? report.weaknesses.map((item, index) => <li key={index}>{item}</li>) : <li>现有记录未显示明确薄弱点。</li>}</ul></div>
        <div className="panel"><h3>后续建议</h3><ul>{report.suggestions.length ? report.suggestions.map((item, index) => <li key={index}>{item}</li>) : <li>复查未完成的验收项。</li>}</ul></div>
        {(report.codeAnalyses?.length ?? 0) > 0 && report.codeIssueCounts && <div className="panel"><h3>代码问题分类</h3><div className="error-counts">{Object.entries(report.codeIssueCounts).map(([name, count]) => <div key={name}><span>{name}</span><strong>{count}</strong></div>)}</div></div>}
      </div>
      {(report.codeAnalyses?.length ?? 0) > 0 && <div className="report-code-analyses"><h3>代码分析记录</h3>{(report.codeAnalyses || []).map((record, index) => <article className="version-row" key={index}><div className="version-number">#{index + 1}</div><div><strong>{record.question}</strong><p>{record.files.length} 个文件 · {record.findingCount} 个问题 · {record.workspacePath}</p><p>{record.summary}</p></div></article>)}</div>}
    </div>}
  </section>;
}
