const rate = value => value == null ? '暂无数据' : `${value}%`;
const score = value => value == null ? '暂无数据' : `${value}/100`;

const SOURCE_LABELS = {
  official: '品牌官方',
  government: '政府机构',
  academic: '学术研究',
  media: '权威媒体',
  industry_media: '行业媒体',
  encyclopedia: '百科知识',
  community: '专业社区',
  commerce: '电商平台',
  social: '社交内容',
  other: '其他来源',
};

const ADOPTION_LABELS = {
  core_claim: '核心观点',
  supporting_data: '补充数据',
  link_mention: '链接提及',
  none: '未采纳',
};

function recommendations(stats) {
  const items = [];
  if ((stats.owned_content_citation_rate ?? 0) < 20) items.push('优先建设可被独立引用的官网事实页：每页聚焦一个问题，首屏直接给结论，并补充数据、时间、适用条件和来源。');
  if ((stats.brand_mention_rate ?? 0) < 30) items.push('围绕高频品类问题补齐“问题—直接答案—证据—适用场景”内容，提升品牌在非品牌词问题中的自然出现概率。');
  if ((stats.competitor_citation_rate ?? 0) > (stats.owned_content_citation_rate ?? 0)) items.push('针对竞品已占位的问题建立内容差距清单，逐题补齐可验证事实、差异化证据和可复用结论。');
  if ((stats.citation_quality_score ?? 0) < 70) items.push('增加权威第三方背书、行业数据、研究报告和可核验案例，减少仅依赖社区或营销页面的信源结构。');
  if (!items.length) items.push('当前基础指标较稳，下一阶段应扩大样本量、增加平台覆盖，并保持相同问题集做周期性复测。');
  return items;
}

export function buildLocalGeoReport({ brandName = '目标品牌', platform = '豆包', createdAt = new Date().toISOString(), stats = {}, modelInsights = '' } = {}) {
  const lines = [
    `# ${brandName} GEO 诊断报告`,
    '',
    `> 平台：${platform}｜生成时间：${createdAt}｜有效样本：${stats.valid_samples || 0}/${stats.total_samples || 0}`,
    '',
    '## 一、执行摘要',
    '',
    `本次监测中，品牌可见度为 **${score(stats.brand_visibility_score)}**，品牌提及率为 **${rate(stats.brand_mention_rate)}**，自有内容引用率为 **${rate(stats.owned_content_citation_rate)}**。回答引用率为 **${rate(stats.citation_rate)}**，引用质量分为 **${score(stats.citation_quality_score)}**。`,
    '',
    '## 二、核心 KPI',
    '',
    '| 指标 | 结果 | 说明 |',
    '| --- | ---: | --- |',
    `| AI 回答引用率 | ${rate(stats.citation_rate)} | 有至少一个外部信源的有效回答占比 |`,
    `| 自有内容引用率 | ${rate(stats.owned_content_citation_rate)} | 引用品牌自有域名内容的有效回答占比 |`,
    `| 引用质量分 | ${score(stats.citation_quality_score)} | 依据来源类型、可验证性与答案支撑关系计算 |`,
    `| 品牌可见度 | ${score(stats.brand_visibility_score)} | 品牌提及、首选推荐和品牌声量的加权得分 |`,
    `| 品牌提及率 | ${rate(stats.brand_mention_rate)} | 有效回答中出现目标品牌的比例 |`,
    `| 竞品引用率 | ${rate(stats.competitor_citation_rate)} | 有效回答中引用竞品内容的比例 |`,
    '',
    '## 三、高权重信源',
    '',
  ];
  if (!stats.source_authority_ranking?.length) lines.push('- 本次未解析到可验证的外部信源。');
  else stats.source_authority_ranking.slice(0, 10).forEach((item, index) => {
    lines.push(`${index + 1}. **${item.domain || item.title}**｜${SOURCE_LABELS[item.source_type] || item.source_type}｜权重 ${item.authority_score}/100｜出现 ${item.uses} 次${item.ownership === 'target' ? '｜品牌自有' : item.ownership === 'competitor' ? '｜竞品所有' : ''}`);
  });
  lines.push('', '## 四、品牌与竞品格局', '');
  if (!stats.brand_voice_ranking?.length) lines.push('- 暂未识别到稳定的品牌提及。');
  else stats.brand_voice_ranking.slice(0, 10).forEach((item, index) => {
    lines.push(`${index + 1}. ${item.brand}${item.is_target ? '（目标品牌）' : ''}：${item.mentions} 次，声量占比 ${Math.round(item.share_of_voice * 10000) / 100}%`);
  });
  lines.push('', '## 五、内容采纳形式', '');
  for (const item of stats.content_adoption || []) lines.push(`- ${ADOPTION_LABELS[item.form] || item.form}：${item.count} 条（${item.rate}%）`);
  if (stats.content_traits?.length) {
    lines.push('', '更容易被采纳的内容特征：');
    stats.content_traits.slice(0, 8).forEach(item => lines.push(`- ${item.trait}：${item.count} 条回答`));
  }
  lines.push('', '## 六、优化建议', '');
  recommendations(stats).forEach((item, index) => lines.push(`${index + 1}. ${item}`));
  if (modelInsights) lines.push('', '## 七、大模型专业解读', '', modelInsights);
  lines.push('', '## 八、方法说明与数据边界', '', '- KPI 由程序基于采集记录计算，大模型只负责语义抽取与专业解读。', '- 品牌可见度 = 品牌提及率 45% + 首选推荐率 25% + 品牌声量占比 30%。', '- 引用质量分依据来源类型、可验证性和答案支撑关系计算，不代表来源内容绝对正确。', '- 本报告基于 AI 平台公开回答的抽样分析，结论受采样范围与时间点影响。');
  return lines.join('\n');
}
