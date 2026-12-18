/**
 * 问题群决策链路聚类、分环节热力图聚合与跨环节/跨平台分层抽样。
 * 解决大问题群（如 100 题 × 多平台）下仅截断前 30 条样本、无法一眼看清决策盲区的问题。
 */
import { aggregateMonitorMetrics } from './monitorMetrics.mjs';
import { findQuestionCategory } from './questionPresets.mjs';

const GENERIC_CLUSTER_RULES = [
  {
    id: 'stage-brand-channel',
    title: '品牌选择与渠道决策',
    shortTitle: '品牌与渠道',
    order: 1,
    re: /大品牌|源头工厂|工厂店|展厅|卖场|授权门店|直营店|团购|工作室|哪家|牌子推荐|口碑|靠谱吗/i,
  },
  {
    id: 'stage-budget-pricing',
    title: '预算报价与防增项',
    shortTitle: '预算与报价',
    order: 2,
    re: /预算|报价|单价|投影面积|展开面积|延米|增项|见光板|超高费|搬楼费|砍价|底价|定金|意向金|多少钱|元\/㎡|套餐|玻璃门/i,
  },
  {
    id: 'stage-material-quality',
    title: '材料环保与防潮鉴别',
    shortTitle: '材料与环保',
    order: 3,
    re: /板材|爱格|克诺斯邦|可丽芙|兔宝宝|千年舟|万华|多层板|欧松板|颗粒板|ENF|F4星|甲醛|防潮|梅雨|发霉|封边|PUR|激光封边|背板|PET|烤漆|吸塑|木皮/i,
  },
  {
    id: 'stage-hardware-craft',
    title: '五金配件与工艺细节',
    shortTitle: '五金与工艺',
    order: 4,
    re: /五金|百隆|海蒂诗|悍高|东泰|铰链|导轨|拉直器|免拉手|反弹器|圆弧|弧形|灯带|海棠角|拼角|隐形门|收口条|留缝|门板厚度/i,
  },
  {
    id: 'stage-layout-storage',
    title: '户型空间与收纳设计',
    shortTitle: '户型与收纳',
    order: 5,
    re: /户型|老破小|精装房|包梁|电视柜|餐边柜|玄关|鞋柜|衣柜|榻榻米|次卧|阳台柜|扫地机器人|800库|家政柜|嵌入式冰箱|儿童房|衣帽间|岛台|收纳/i,
  },
  {
    id: 'stage-style-color',
    title: '风格搭配与花色选型',
    shortTitle: '风格与花色',
    order: 6,
    re: /风格|中古风|奶油风|侘寂风|极简|花色|色卡|色差|门墙柜同色|白色柜门|指纹印|开放格|造型线条|颜值|配色/i,
  },
  {
    id: 'stage-schedule-delivery',
    title: '装修衔接与工期管理',
    shortTitle: '衔接与工期',
    order: 7,
    re: /水电|初尺|复尺|吊顶|窗帘盒|地板|瓷砖|乳胶漆|门套|踢脚线|工期|排期|物业|补板|交付入住|什么时候/i,
  },
  {
    id: 'stage-contract-aftersale',
    title: '合同签约、验收与售后',
    shortTitle: '合同与售后',
    order: 8,
    re: /合同|补充协议|霸王条款|付款比例|尾款|验货|安装当天|验收|玻璃胶|美缝|质保|保修|量尺失误|返工|延期|12315|维权|除味|通风/i,
  },
];

export function classifyQuestionCluster(question = '') {
  const exact = findQuestionCategory(question);
  if (exact) return exact;
  const raw = String(question || '').trim();
  for (const rule of GENERIC_CLUSTER_RULES) {
    if (rule.re.test(raw)) {
      return { id: rule.id, title: rule.title, shortTitle: rule.shortTitle, order: rule.order };
    }
  }
  return { id: 'stage-general', title: '综合选型与场景咨询', shortTitle: '综合咨询', order: 99 };
}

function resolveClusterTone(validSamples, visibilityScore) {
  if (!validSamples) return { tone: 'empty', toneLabel: '待采集' };
  const vis = Number(visibilityScore);
  if (!Number.isFinite(vis) || vis < 20) return { tone: 'blindspot', toneLabel: '曝光盲区' };
  if (vis < 40) return { tone: 'weak', toneLabel: '薄弱环节' };
  if (vis < 65) return { tone: 'medium', toneLabel: '稳健环节' };
  return { tone: 'strong', toneLabel: '优势环节' };
}

/**
 * 按用户决策链路聚合大问题群的核心 KPI，供前端热力图与 PDF 报告展示。
 */
export function aggregateClusterMetrics(results = [], targetBrands = [], options = {}) {
  const groups = new Map();
  for (const item of results || []) {
    if (!item || typeof item !== 'object') continue;
    const meta = classifyQuestionCluster(item.question);
    if (!groups.has(meta.id)) {
      groups.set(meta.id, { meta, items: [], uniqueQuestions: new Set() });
    }
    const bucket = groups.get(meta.id);
    bucket.items.push(item);
    const q = String(item.question || '').trim();
    if (q) bucket.uniqueQuestions.add(q);
  }

  return [...groups.values()]
    .sort((a, b) => a.meta.order - b.meta.order || a.meta.title.localeCompare(b.meta.title, 'zh-CN'))
    .map(({ meta, items, uniqueQuestions }) => {
      const stats = aggregateMonitorMetrics(items, targetBrands, options);
      const { tone, toneLabel } = resolveClusterTone(stats.valid_samples, stats.brand_visibility_score);
      const topCompetitors = (stats.brand_voice_ranking || [])
        .filter(entry => !entry.is_target)
        .slice(0, 3)
        .map(entry => entry.brand);
      return {
        id: meta.id,
        title: meta.title,
        shortTitle: meta.shortTitle,
        order: meta.order,
        questionCount: uniqueQuestions.size,
        total_samples: stats.total_samples,
        valid_samples: stats.valid_samples,
        failed_samples: stats.failed_samples,
        brand_mention_rate: stats.brand_mention_rate,
        brand_visibility_score: stats.brand_visibility_score,
        owned_content_citation_rate: stats.owned_content_citation_rate,
        citation_quality_score: stats.citation_quality_score,
        opening_mention_rate: stats.opening_mention_rate,
        opportunity_count: stats.opportunity_count,
        topCompetitors,
        tone,
        toneLabel,
      };
    });
}

/**
 * 跨决策环节 × 跨平台轮询分层抽样：
 * 当大问题群有数百条有效回答时，均匀覆盖全部决策环节与各平台，避免 .slice(0, 30) 漏掉中后段环节。
 */
export function stratifiedSampleResults(results = [], { maxTotal = 32 } = {}) {
  const valid = (results || []).filter(item => {
    if (!item || item.error) return false;
    const ans = String(item.answer?.text ?? item.answer ?? '').trim();
    return ans.length > 0;
  });
  const limit = Math.max(1, Number(maxTotal) || 32);
  if (valid.length <= limit) return valid;

  /* 按决策环节 -> 平台建立两级轮询队列 */
  const clusterMap = new Map();
  for (const item of valid) {
    const cluster = classifyQuestionCluster(item.question);
    if (!clusterMap.has(cluster.id)) {
      clusterMap.set(cluster.id, { order: cluster.order, platformQueues: new Map(), platformOrder: [], cursor: 0 });
    }
    const bucket = clusterMap.get(cluster.id);
    const platform = String(item.platform || 'unknown');
    if (!bucket.platformQueues.has(platform)) {
      bucket.platformQueues.set(platform, []);
      bucket.platformOrder.push(platform);
    }
    bucket.platformQueues.get(platform).push(item);
  }

  const orderedClusters = [...clusterMap.values()].sort((a, b) => a.order - b.order);
  const picked = [];
  let progressed = true;

  while (picked.length < limit && progressed) {
    progressed = false;
    for (const bucket of orderedClusters) {
      if (picked.length >= limit) break;
      const pCount = bucket.platformOrder.length;
      for (let attempt = 0; attempt < pCount; attempt += 1) {
        const idx = (bucket.cursor + attempt) % pCount;
        const queue = bucket.platformQueues.get(bucket.platformOrder[idx]);
        if (queue && queue.length > 0) {
          picked.push(queue.shift());
          bucket.cursor = (idx + 1) % pCount;
          progressed = true;
          break;
        }
      }
    }
  }

  return picked;
}
