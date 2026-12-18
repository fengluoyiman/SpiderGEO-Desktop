const count = (text, pattern) => (String(text || '').match(pattern) || []).length;
const parseHost = value => String(value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const normalizeDomain = value => parseHost(value).replace(/^www\./i, '');

/** 识别站点对 /robots.txt 或 /llms.txt 返回的 200 OK HTML 软 404/SPA 回退页 */
export function isHtmlFallbackDocument(raw = '') {
  const head = String(raw || '').trim().slice(0, 600);
  if (!head) return false;
  return /^(?:<!doctype\s+html\b|<html\b|<head\b|<meta\b|<title\b)/i.test(head)
    || (/<html\b/i.test(head) && /<(?:head|body|script|div)\b/i.test(head));
}

export function analyzeRobotsText(raw = '') {
  const text = isHtmlFallbackDocument(raw) ? '' : String(raw || '');
  const bots = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Bytespider'].map(name => {
    const section = text.match(new RegExp(`User-agent:\\s*${name}([\\s\\S]*?)(?=User-agent:|$)`, 'i'))?.[1] || '';
    const blocked = /Disallow:\s*\/\s*(?:\r?\n|$)/i.test(section);
    return { name, status: section ? (blocked ? 'blocked' : 'allowed') : 'unspecified' };
  });
  return { exists: Boolean(text.trim()), bots };
}

export function analyzeHomepageHtml(raw = '') {
  const html = String(raw || '');
  const visible = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const scriptCount = count(html, /<script\b/gi);
  const h1Count = count(html, /<h1\b/gi);
  const h2Count = count(html, /<h2\b/gi);
  const schemaCount = count(html, /application\/ld\+json/gi);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() || '';
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)?.[1]
    || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)?.[1] || '';
  return {
    fetched: Boolean(html.trim()),
    htmlBytes: html.length,
    visibleTextLength: visible.length,
    title,
    description,
    h1Count,
    h2Count,
    schemaCount,
    canonical: /<link[^>]+rel=["']canonical["']/i.test(html),
    likelyJsBlocked: Boolean(html.trim()) && visible.length < 500 && scriptCount >= 5,
  };
}

export function buildTechnicalAuditSnapshot({ domain = '', homepage = '', robots = '', llms = '', errors = [] } = {}) {
  const normalized = normalizeDomain(domain);
  const homepageAudit = analyzeHomepageHtml(homepage);
  const robotsAudit = analyzeRobotsText(robots);
  const validLlms = Boolean(String(llms || '').trim()) && !isHtmlFallbackDocument(llms);
  const checks = [
    { label: '首页可访问', status: homepageAudit.fetched ? 'pass' : 'fail', detail: homepageAudit.fetched ? `抓取到 ${homepageAudit.visibleTextLength} 个可见字符` : '未获取到首页 HTML' },
    { label: 'AI 爬虫策略', status: robotsAudit.exists && robotsAudit.bots.some(item => item.status === 'blocked') ? 'fail' : robotsAudit.exists ? 'pass' : 'warning', detail: robotsAudit.exists ? robotsAudit.bots.map(item => `${item.name}：${item.status === 'blocked' ? '阻止' : item.status === 'allowed' ? '允许' : '未单独声明'}`).join('；') : '未发现有效 robots.txt 或无法读取' },
    { label: 'llms.txt', status: validLlms ? 'pass' : 'warning', detail: validLlms ? '已发现 llms.txt' : '未发现有效 llms.txt' },
    { label: '结构化数据', status: homepageAudit.schemaCount > 0 ? 'pass' : 'warning', detail: homepageAudit.schemaCount > 0 ? `发现 ${homepageAudit.schemaCount} 个 JSON-LD 区块` : '首页未发现 JSON-LD' },
    { label: '标题层级', status: homepageAudit.h1Count === 1 ? 'pass' : 'warning', detail: `H1 ${homepageAudit.h1Count} 个，H2 ${homepageAudit.h2Count} 个` },
    { label: '首屏 HTML 可解析性', status: homepageAudit.likelyJsBlocked ? 'fail' : homepageAudit.fetched ? 'pass' : 'warning', detail: homepageAudit.likelyJsBlocked ? '可见正文偏少且脚本较多，可能依赖 JS 渲染' : '未发现明显的纯 JS 内容阻塞信号' },
    { label: '基础元信息', status: homepageAudit.title && homepageAudit.description ? 'pass' : 'warning', detail: `标题：${homepageAudit.title ? '有' : '缺少'}；描述：${homepageAudit.description ? '有' : '缺少'}；Canonical：${homepageAudit.canonical ? '有' : '缺少'}` },
    { label: '实体一致性', status: 'manual', detail: '需结合百科、知识图谱、媒体账号和工商/品牌资料进行外部核验' },
  ];
  return { domain: normalized, homepage: homepageAudit, robots: robotsAudit, llmsExists: validLlms, checks, errors };
}

export async function auditOwnedDomains(fetchUrl, domains = []) {
  const output = [];
  for (const domain of domains) {
    const rawHost = parseHost(domain);
    const normalized = normalizeDomain(domain);
    if (!normalized) continue;
    const primaryHost = rawHost || normalized;
    const altHost = /^www\./i.test(primaryHost) ? normalized : `www.${normalized}`;
    const errors = [];
    const loadWithFallback = async (pathname, label) => {
      try { return await fetchUrl(`https://${primaryHost}${pathname}`); }
      catch (firstErr) {
        if (altHost !== primaryHost) {
          try { return await fetchUrl(`https://${altHost}${pathname}`); }
          catch {}
        }
        errors.push(`${label}：${String(firstErr?.message || firstErr).slice(0, 120)}`);
        return '';
      }
    };
    const [homepage, robots, llms] = await Promise.all([
      loadWithFallback('/', '首页'),
      loadWithFallback('/robots.txt', 'robots.txt'),
      loadWithFallback('/llms.txt', 'llms.txt'),
    ]);
    output.push(buildTechnicalAuditSnapshot({ domain: normalized, homepage, robots, llms, errors }));
  }
  return output;
}
