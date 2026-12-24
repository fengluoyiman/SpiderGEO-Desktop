import React from 'react';

const clamp = value => Math.max(0, Math.min(100, Number(value) || 0));
const display = value => value == null ? '—' : value;
const formatDuration = value => {
  const seconds = Math.round((Number(value) || 0) / 1000);
  if (!seconds) return '未记录';
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
};

function PdfIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 2h8l4 4v16H6z" /><path d="M14 2v5h5M8.5 16.5h7M8.5 13h7M8.5 10h3" /></svg>;
}

function ReportBars({ items = [], valueKey, labelKey, suffix = '' }) {
  const max = Math.max(1, ...items.map(item => Number(item[valueKey]) || 0));
  if (!items.length) return <p className="geo-report-empty">暂无可比较数据。</p>;
  return <div className="geo-report-bars">{items.map(item => {
    if (item[valueKey] == null) return <div className="geo-report-bar" key={item.platform || item[labelKey]}>
      <div><span>{item[labelKey]}</span><b>暂无数据</b></div>
    </div>;
    const value = Number(item[valueKey]) || 0;
    return <div className="geo-report-bar" key={item.platform || item[labelKey]}>
      <div><span>{item[labelKey]}</span><b>{value}{suffix}</b></div>
      <i aria-hidden="true"><b style={{ width: `${Math.max(value ? 3 : 0, value / max * 100)}%` }} /></i>
    </div>;
  })}</div>;
}

export default function ProfessionalGeoReport({ report, onExportPdf, onCopy, exporting = false }) {
  const stats = report?.stats || {};
  return <article className="professional-report">
    <header className="professional-report-head">
      <div><span>SPIDERGEO · {report.reportModeLabel || 'BRAND INTELLIGENCE'}</span><h2>{report.title}</h2><p>{report.subtitle}</p></div>
      <div className="geo-report-actions">
        <button type="button" className="monitor-button secondary" onClick={onCopy}>复制文字版</button>
        <button type="button" className="monitor-button primary geo-pdf-button" onClick={onExportPdf} disabled={exporting}><PdfIcon />{exporting ? '正在生成 PDF…' : '导出专业 PDF'}</button>
      </div>
    </header>

    {report.sampleMaturity && <section className={`professional-sample-maturity ${report.sampleMaturity.level}`}>
      <div className="sample-maturity-score"><strong>{report.sampleMaturity.score}</strong><span>样本可信度 / 100</span><b>{report.sampleMaturity.label}</b></div>
      <div className="sample-maturity-copy">
        <h3>本次结论基于多少样本？</h3>
        {report.sampleMaturity.method.map((item, index) => <p key={index}>{item}</p>)}
        <div className="sample-maturity-meta"><span>采集耗时 <b>{formatDuration(report.sampleMaturity.collectionDurationMs)}</b></span><span>分析耗时 <b>{formatDuration(report.sampleMaturity.analysisDurationMs)}</b></span><span>模型调用 <b>{report.sampleMaturity.modelCallCount} 次</b></span></div>
        {!!report.sampleMaturity.gaps.length && <p className="sample-maturity-gap">要形成更稳定结论，还需要：{report.sampleMaturity.gaps.join('；')}。</p>}
      </div>
    </section>}

    <section className="professional-report-summary">
      <div className="professional-report-summary-copy">
        <span className="professional-report-section-number">01</span>
        <h3>执行摘要</h3>
        {(report.executive || []).map((item, index) => <p key={index}>{item}</p>)}
      </div>
      <div className={`professional-report-grade ${report.grade?.tone || 'neutral'}`}>
        <strong>{display(report.headlineScore)}</strong>
        <span>{report.headlineLabel}</span>
        <b>{report.grade?.label}</b>
      </div>
    </section>

    {!!report.expertFindings?.length && <section className="professional-report-section professional-report-expert">
      <div className="professional-report-section-head"><div><span>研判</span><h3>核心症结与战略判断</h3></div><p>承接执行摘要，提炼决定品牌可见度上限的关键矛盾</p></div>
      <div>{report.expertFindings.map((item, index) => <article key={`${item.title}-${index}`}><b>{item.title}</b><p><span>数据证据</span>{item.evidence}</p><p><span>业务含义</span>{item.implication}</p></article>)}</div>
    </section>}

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>02</span><h3>核心指标</h3></div><p>将“被提及”“排在开头”与“自有内容被引用”分层评估</p></div>
      <div className="professional-report-kpis">{(report.kpis || []).map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}<small>{item.unit}</small></strong><p>{item.note}</p></div>)}</div>
      <div className="professional-report-detail-kpis">{(report.visibilityDiagnostics || []).map(item => <div key={item.label}><span>{item.label}</span><b>{item.value}</b><small>{item.note}</small></div>)}</div>
      <div className="professional-report-method"><h4>评分口径</h4>{(report.scoringMethodology || []).map(item => <div key={item.metric}><b>{item.metric}</b><span>{item.formula}</span><p>{item.reason}</p></div>)}</div>
    </section>

    {report.brandTrust && <section className="professional-report-section professional-brand-trust">
      <div className="professional-report-section-head"><div><span>信任</span><h3>品牌靠谱度与证据链诊断</h3></div><p>品牌已被点名，重点不再是“有没有出现”</p></div>
      <p className="brand-trust-explanation">{report.brandTrust.explanation}</p>
      <div className="brand-trust-evidence">{report.brandTrust.evidenceChain.map(item => <div key={item.label}><span>{item.label}</span><b>{item.value}</b><small>{item.note}</small></div>)}</div>
      <div className="brand-trust-framework"><h4>“怎么样、靠谱吗”问题的推荐回答框架</h4><ol>{report.brandTrust.answerFramework.map(item => <li key={item}>{item}</li>)}</ol></div>
    </section>}

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>03</span><h3>平台表现对比</h3></div><p>{report.platformNames.join(' · ')}</p></div>
      <div className="professional-report-chart-grid">
        <div className="professional-report-chart"><h4>品牌可见度</h4><ReportBars items={report.platformMetrics} valueKey="brand_visibility_score" labelKey="label" /></div>
        <div className="professional-report-chart"><h4>自有内容引用率</h4><ReportBars items={report.platformMetrics} valueKey="owned_content_citation_rate" labelKey="label" suffix="%" /></div>
      </div>
      {!!report.platformNarratives?.length && <div className="professional-platform-narratives" style={{ marginTop: '14px' }}>{report.platformNarratives.map(item => <article key={item.platform}><h4>{item.platform}</h4><p>{item.analysis}</p></article>)}</div>}
    </section>

    {Array.isArray(report.clusterMetrics) && report.clusterMetrics.length >= 2 && <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>链路</span><h3>决策链路分环节可见度热力图</h3></div><p>将大问题群按用户决策阶段聚合，一眼定位优势环节与曝光盲区</p></div>
      <div className="professional-cluster-heatmap" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px' }}>
        {report.clusterMetrics.map(item => {
          const vis = clamp(item.brand_visibility_score);
          const toneColor = item.tone === 'strong' ? '#12B76A' : item.tone === 'medium' ? '#534AB7' : item.tone === 'weak' ? '#D58A28' : item.tone === 'blindspot' ? '#D92D20' : '#98A2B3';
          return <article key={item.id} style={{ border: '1px solid #E3DFF3', borderLeft: `4px solid ${toneColor}`, borderRadius: '8px', padding: '11px 12px', background: '#FAF9FF' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
              <b style={{ fontSize: '13px', color: '#182033' }}>{item.shortTitle || item.title}</b>
              <span style={{ fontSize: '11px', padding: '1px 7px', borderRadius: '99px', background: `${toneColor}18`, color: toneColor, fontWeight: 600 }}>{item.toneLabel}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#475467', marginBottom: '5px' }}>
              <span>可见度 <b style={{ color: '#182033' }}>{display(item.brand_visibility_score)}</b></span>
              <span>提及率 <b style={{ color: '#182033' }}>{item.brand_mention_rate == null ? '—' : `${item.brand_mention_rate}%`}</b></span>
            </div>
            <div style={{ height: '6px', borderRadius: '99px', background: '#E9E6F8', overflow: 'hidden', marginBottom: '6px' }}>
              <div style={{ width: `${Math.max(vis ? 4 : 0, vis)}%`, height: '100%', background: toneColor, borderRadius: '99px' }} />
            </div>
            <div style={{ fontSize: '11px', color: '#667085', display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
              <span>{item.questionCount} 题 · {item.valid_samples} 有效样本</span>
              <span>缺口 {item.opportunity_count || 0}</span>
            </div>
            {!!item.topCompetitors?.length && <div style={{ fontSize: '11px', color: '#667085', marginTop: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>在场竞品：{item.topCompetitors.join('、')}</div>}
          </article>;
        })}
      </div>
    </section>}

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>04</span><h3>信源与竞争格局</h3></div><p>高权重来源、品牌声量与机会缺口</p></div>
      <div className="professional-report-chart-grid">
        <div className="professional-report-chart"><h4>高权重信源</h4><ReportBars items={(report.sources || []).slice(0, 8).map(item => ({ label: item.domain || item.title, value: item.authority_score }))} valueKey="value" labelKey="label" /></div>
        <div className="professional-report-chart"><h4>品牌声量占比</h4><ReportBars items={(report.competitors || []).slice(0, 8).map(item => ({ label: item.brand, value: item.sharePct }))} valueKey="value" labelKey="label" suffix="%" /></div>
      </div>
      <div className="professional-report-opportunities">
        <h4>优先机会问题</h4>
        {(report.opportunities || []).length ? <table><thead><tr><th>平台</th><th>问题</th><th>在场竞品</th></tr></thead><tbody>{report.opportunities.map((item, index) => <tr key={`${item.platform}-${item.question}-${index}`}><td>{item.platform}</td><td>{item.question}</td><td>{item.competitors.join('、')}</td></tr>)}</tbody></table> : <p className="geo-report-empty">本次未识别到明确的竞品独占问题。</p>}
      </div>
    </section>

    {(report.diagnosticEssay || report.contentStrategyEssay) && <section className="professional-report-section professional-report-narrative">
      <div className="professional-report-section-head"><div><span>深度</span><h3>连续诊断与内容策略</h3></div><p>贯通指标、平台、信源与竞品数据，推导核心成因与破局策略</p></div>
      {report.diagnosticEssay && <div className="professional-narrative-essay"><h4>整体深度诊断</h4>{report.diagnosticEssay.split(/\n+/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}
      {report.contentStrategyEssay && <div className="professional-narrative-essay"><h4>内容与信源破局策略</h4>{report.contentStrategyEssay.split(/\n+/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}
      {!!report.exampleRecommendations?.length && <div className="professional-examples"><h4>具体写法示例</h4>{report.exampleRecommendations.map((item, index) => <article key={`${item.scenario}-${index}`}><b>{item.scenario}</b><blockquote>{item.example}</blockquote>{item.rationale && <p>{item.rationale}</p>}</article>)}</div>}
    </section>}

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>05</span><h3>各平台信源与文章结构偏好</h3></div><p>仅基于实际成功打开的引用文章，共 {report.openedSourceCount || 0} 篇</p></div>
      {(report.platformContentPreferences || []).length ? <div className="professional-content-preferences">{report.platformContentPreferences.map(item => <article key={item.platform}>
        <header><b>{item.label}</b><span>{item.openedSources} 篇可研究信源 · {item.openedSources >= 5 ? '可形成方向' : item.openedSources >= 3 ? '初步倾向' : '样本不足'}</span></header>
        <dl>
          <dt>常见来源</dt><dd>{item.families.length ? item.families.slice(0, 5).map(entry => <span key={entry.name}>{entry.name}<b>{entry.uses}</b></span>) : '样本不足'}</dd>
          <dt>内容形态</dt><dd>{item.formats.length ? item.formats.slice(0, 6).map(entry => <span key={entry.name}>{entry.name}<b>{entry.uses}</b></span>) : '样本不足'}</dd>
          <dt>文章结构</dt><dd>{item.structures.length ? item.structures.slice(0, 6).map(entry => <span key={entry.name}>{entry.name}<b>{entry.uses}</b></span>) : '样本不足'}</dd>
        </dl>
        {item.semantic?.summary && <p>{item.semantic.summary}</p>}
      </article>)}</div> : <p className="geo-report-empty">尚未成功打开可研究的引用文章，暂不能判断平台内容偏好。</p>}
    </section>

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>06</span><h3>AI 回答关注点与专业术语</h3></div><p>AI 在回答用户问题时反复检查什么</p></div>
      <div className="professional-content-intelligence">
        <div><h4>高频决策维度</h4>{(report.answerConcerns || []).length ? <ReportBars items={report.answerConcerns.slice(0, 12)} valueKey="evidence_count" labelKey="topic" suffix=" 次" /> : <p className="geo-report-empty">本次有效回答 {report.sampleMaturity?.validAnswers || 0} 条、大模型抽取 {report.sampleMaturity?.extractedCount || 0} 条；建议至少积累 30 条有效回答后提炼稳定决策维度。</p>}</div>
        <div><h4>专业术语与内容要求</h4>{(report.professionalTerms || []).length ? <table><thead><tr><th>术语</th><th>频次</th><th>应如何使用</th></tr></thead><tbody>{report.professionalTerms.slice(0, 15).map(item => <tr key={item.term}><td><b>{item.term}</b></td><td>{item.evidence_count}</td><td>{item.content_advice || item.context}</td></tr>)}</tbody></table> : <p className="geo-report-empty">尚未形成术语结论。需要完成大模型语义抽取，并建议至少积累 20–30 条有效回答。</p>}</div>
      </div>
    </section>

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>07</span><h3>逐题内容解决方案</h3></div><p>问题—关注点—缺失证据—文章结构—专业词</p></div>
      {(report.queryBriefs || []).length ? <div className="professional-query-briefs">{report.queryBriefs.map((item, index) => <details key={`${item.question}-${index}`} open={index < 3}>
        <summary><span>{index + 1}</span><div><b>{item.question}</b><small>{item.recommended_title || item.intent}</small></div></summary>
        <div className="professional-query-brief-body">
          <section><h4>AI 关注点</h4><p>{item.ai_concerns.join('、') || '待补充'}</p></section>
          <section><h4>当前缺失证据</h4><p>{item.missing_evidence.join('、') || '未识别明确缺口'}</p></section>
          <section className="wide"><h4>建议文章结构</h4><ol>{item.recommended_structure.map(value => <li key={value}>{value}</li>)}</ol></section>
          <section><h4>必须出现的专业词</h4><div className="professional-term-chips">{item.required_terms.map(value => <span key={value}>{value}</span>)}</div></section>
          <section><h4>建议争取的信源</h4><p>{item.source_targets.join('、') || '品牌官网与权威第三方'}</p></section>
          {!!item.local_factors.length && <section className="wide"><h4>地域 / 场景因素</h4>{item.local_factors.map(value => <p key={value.name}><span className={`factor-status ${value.status}`}>{value.status === 'observed' ? '已观察' : '建议验证'}</span><b>{value.name}</b>：{value.reason}</p>)}</section>}
        </div>
      </details>)}</div> : <p className="geo-report-empty">当前没有逐题简报。大模型抽取成功 {report.sampleMaturity?.extractedCount || 0} 条；请检查模型配置或增加有效回答后重新分析。{report.analysisError ? ` 分析提示：${report.analysisError}` : ''}</p>}
    </section>

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>08</span><h3>技术与基础设施检查</h3></div><p>AI 爬虫、可解析性、结构化数据与实体一致性</p></div>
      {(report.technicalAudit || []).length ? <div className="professional-technical-audit">{report.technicalAudit.map(domain => <section key={domain.domain}><h4>{domain.domain}</h4><div>{domain.checks.map(item => <article key={item.label}><span className={`technical-status ${item.status}`}>{item.status === 'pass' ? '通过' : item.status === 'fail' ? '需修复' : item.status === 'manual' ? '需核验' : '建议完善'}</span><div><b>{item.label}</b><p>{item.detail}</p></div></article>)}</div></section>)}</div> : <p className="geo-report-empty">请填写品牌官网或自有内容域名，系统将检查 robots.txt、llms.txt、结构化数据和 HTML 可解析性。</p>}
    </section>

    <section className="professional-report-section">
      <div className="professional-report-section-head"><div><span>09</span><h3>90 天优化路线图</h3></div><p>每项建议均绑定问题、交付物和验证指标</p></div>
      <div className="professional-report-recommendations">{(report.recommendations || []).map(item => <section key={`${item.priority}-${item.title}`}>
        <header><span>{item.priority}</span><div><b>{item.title}</b><small>{item.window}</small></div></header>
        <dl><dt>对应问题</dt><dd>{item.problem}</dd><dt>核心动作</dt><dd>{item.action}</dd><dt>交付物</dt><dd>{item.deliverable}</dd><dt>验证指标</dt><dd>{item.validation}</dd></dl>
      </section>)}</div>
    </section>

    <footer className="professional-report-foot"><b>方法与数据边界</b>{!!report.riskNotes?.length && report.riskNotes.map((note, idx) => <p key={`risk-${idx}`}>• 结论边界：{note}</p>)}{(report.methodology || []).map((item, index) => <p key={index}>{index + 1}. {item}</p>)}</footer>
  </article>;
}
