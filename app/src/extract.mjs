const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK_TAGS = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const NOISE_TAGS = new Set(['nav', 'footer', 'aside', 'form', 'dialog', 'button', 'select', 'textarea', 'iframe']);
const NOISE_CLASS_RE = /(?:^|[\s_-])(?:nav|navbar|navigation|menu|submenu|dropdown|topbar|toolbar|footer|copyright|icp|beian|备案|版权|masthead|site-head|contact|hotline|telephone|qrcode|wechat|weixin|公众号|二维码|客服|sidebar|sider|share|social|comment|comments|login|logout|register|signin|signup|search|breadcrumb|crumb|sitemap|pagination|pager|recommend|related|relevant|readmore|banner|advert|广告|tags?|tabbar|hidden)(?:[\s_-]|$)/i;
const CONTENT_CLASS_RE = /(?:^|[\s_-])(?:content|article|post|entry|detail|main|text|body|story|news|正文|内容|详情|文章)(?:[\s_-]|$)/i;
const NAV_WORDS = new Set([
  '首页', '主页', '网站首页', '网站主页', '关于我们', '公司简介', '集团简介', '企业简介', '公司介绍', '企业介绍', '公司概况', '品牌介绍', '发展历程', '荣誉资质',
  '新闻中心', '新闻资讯', '新闻动态', '公司新闻', '行业新闻', '行业动态', '媒体报道', '产品中心', '产品展示', '产品介绍', '产品与服务', '产品分类',
  '解决方案', '服务支持', '服务中心', '技术支持', '客户服务', '售后服务', '下载中心', '资料下载', '人才招聘', '招贤纳士', '加入我们', '联系我们', '联系方式',
  '在线留言', '在线咨询', '网站地图', '站点地图', '设为首页', '收藏本站', '友情链接', '合作伙伴', '法律声明', '隐私政策', '隐私保护', '版权声明',
  '免责声明', '会员登录', '登录', '注册', 'English', '简体中文', '繁體中文', '栏目导航', '快捷导航', '热门文章', '相关新闻', '相关资讯', '推荐阅读', '猜你喜欢',
]);

function removeInvisible(value) {
  return Array.from(String(value || '')).filter(ch => {
    const cp = ch.codePointAt(0);
    return !((cp >= 0xE000 && cp <= 0xF8FF)
      || (cp >= 0x200B && cp <= 0x200F)
      || cp === 0x2028 || cp === 0x2029 || cp === 0x00AD || cp === 0xFEFF);
  }).join('');
}

const NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  hellip: '…', mdash: '—', ndash: '–', middot: '·', bull: '•',
  times: '×', le: '≤', ge: '≥', plusmn: '±', deg: '°',
  sup2: '²', sup3: '³', frac12: '½', copy: '©', reg: '®', trade: '™',
};

function decodeEntities(value) {
  return String(value || '')
    .replace(/&([a-z][a-z0-9]+);?/gi, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match)
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(Math.min(n, 0x10ffff)) : '';
    })
    .replace(/&#(\d+);?/g, (_m, num) => {
      const n = Number(num);
      return Number.isFinite(n) ? String.fromCodePoint(Math.min(n, 0x10ffff)) : '';
    });
}

export function htmlToText(html) {
  let s = String(html || '')
    .replace(/<(script|style|noscript|template|svg|iframe)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr|\/blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = removeInvisible(decodeEntities(s))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n');
  return s.trim();
}

function getAttr(attrs, name) {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = String(attrs || '').match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function parseTree(html) {
  const root = { tag: '#root', attrs: '', children: [], parent: null };
  let current = root;
  let last = 0;
  const token = /<\/?([a-z][\w:-]*)([^>]*?)>/gi;
  let match;
  const appendText = text => {
    if (!text) return;
    current.children.push({ tag: '#text', attrs: '', text: decodeEntities(text), children: [], parent: current });
  };
  const closeTo = tag => {
    let node = current;
    while (node !== root) {
      if (node.tag === tag) {
        current = node.parent || root;
        return;
      }
      node = node.parent;
    }
  };
  while ((match = token.exec(html))) {
    appendText(html.slice(last, match.index));
    last = token.lastIndex;
    const closing = match[0][1] === '/';
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    if (closing) {
      closeTo(tag);
      continue;
    }
    if (tag === 'br') {
      appendText('\n');
      continue;
    }
    if (VOID_TAGS.has(tag)) continue;
    const node = { tag, attrs, children: [], parent: current };
    current.children.push(node);
    if (!/\/\s*$/.test(attrs)) current = node;
  }
  appendText(html.slice(last));
  return root;
}

function fold(node) {
  if (node.tag === '#text') {
    return { text: node.text || '', linkText: '', linkCount: 0 };
  }
  let text = '';
  let linkText = node.tag === 'a' ? '' : '';
  let linkCount = node.tag === 'a' ? 1 : 0;
  for (const child of node.children || []) {
    const result = fold(child);
    text += result.text;
    linkText += result.linkText;
    linkCount += result.linkCount;
  }
  if (node.tag === 'a') linkText += text;
  node._text = text;
  node._linkText = linkText;
  node._linkCount = linkCount;
  return { text, linkText, linkCount };
}

function isHidden(node) {
  const attrs = node.attrs || '';
  const style = getAttr(attrs, 'style');
  const cls = `${getAttr(attrs, 'class')} ${getAttr(attrs, 'id')}`;
  return /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0/i.test(style)
    || /(?:^|[\s_-])hidden(?:[\s_-]|$)/i.test(cls)
    || /(?:^|\s)hidden(?:\s|$)/i.test(attrs)
    || /^true$/i.test(getAttr(attrs, 'aria-hidden'));
}

function linkDense(node) {
  const length = String(node._text || '').trim().length;
  if (node._linkCount < 3 || !length) return false;
  const density = String(node._linkText || '').trim().length / length;
  return density >= 0.45 && length <= 4000;
}

function markNoise(node, inherited = false) {
  if (node.tag === '#text') return;
  const attrs = node.attrs || '';
  const className = `${getAttr(attrs, 'class')} ${getAttr(attrs, 'id')}`;
  const meta = `${className} ${getAttr(attrs, 'role')} ${getAttr(attrs, 'aria-label')} ${getAttr(attrs, 'title')}`;
  const headerLike = /(?:^|[\s_-])(?:header|site-header|top-links|toplinks|head-nav)(?:[\s_-]|$)/i.test(className);
  const direct = isHidden(node)
    || NOISE_TAGS.has(node.tag)
    || /^(script|style|noscript|template|svg)$/i.test(node.tag)
    || NOISE_CLASS_RE.test(meta)
    || (headerLike && node._linkCount >= 2)
    || (['div', 'section', 'ul', 'ol', 'dl'].includes(node.tag) && linkDense(node));
  node._killed = inherited || direct;
  for (const child of node.children || []) markNoise(child, node._killed);
}

function walk(node, fn) {
  fn(node);
  for (const child of node.children || []) walk(child, fn);
}

function isContentClass(node) {
  const attrs = node.attrs || '';
  const meta = `${getAttr(attrs, 'class')} ${getAttr(attrs, 'id')}`;
  return !NOISE_CLASS_RE.test(meta) && CONTENT_CLASS_RE.test(meta);
}

function pickRoot(root) {
  const candidates = [];
  walk(root, node => {
    if (node.tag === '#text' || node._killed) return;
    const length = String(node._text || '').trim().length;
    if (node.tag === 'article' && length >= 40) candidates.push({ node, rank: 6 });
    else if (node.tag === 'main' && length >= 40) candidates.push({ node, rank: 5 });
    else if (isContentClass(node) && length >= 80) candidates.push({ node, rank: 4 });
  });
  candidates.push({ node: root, rank: 3 });
  candidates.sort((a, b) => (b.rank * 1000000 + Math.min(String(b.node._text || '').length, 500000))
    - (a.rank * 1000000 + Math.min(String(a.node._text || '').length, 500000)));
  return candidates[0].node;
}

function render(node, out) {
  if (node._killed) return;
  if (node.tag === '#text') {
    out.push(node.text || '');
    return;
  }
  const block = BLOCK_TAGS.has(node.tag);
  if (block && out.length && out[out.length - 1] !== '\n') out.push('\n');
  if (node.tag === 'li' || node.tag === 'dd') out.push('· ');
  if (node.tag === 'td' || node.tag === 'th') out.push(' ');
  for (const child of node.children || []) render(child, out);
  if (node.tag === 'td' || node.tag === 'th') out.push(' ');
  if (block && out.length && out[out.length - 1] !== '\n') out.push('\n');
}

function isPureNav(line) {
  const original = line.trim();
  if (!original || original.length > 30) return false;
  const key = original.replace(/[\s>»›｜|·•,，、/\\→／]+/g, '');
  if (!key || NAV_WORDS.has(key)) return NAV_WORDS.has(key);
  if (!/^[一-鿿A-Za-z0-9]{2,24}$/.test(key)) return false;
  const words = [...NAV_WORDS].sort((a, b) => b.length - a.length);
  let rest = key;
  let consumed = 0;
  while (rest) {
    const word = words.find(item => rest.startsWith(item));
    if (!word) return false;
    rest = rest.slice(word.length);
    consumed += word.length;
  }
  return consumed >= 4;
}

function cleanLines(text, title = '') {
  const lines = String(text || '').replace(/\r/g, '').split(/\n+/);
  const output = [];
  const drop = line => {
    if (!line || /^[·•▪\-—_=|｜\s.,，。:：;；!！?？]+$/.test(line)) return true;
    if (isPureNav(line)) return true;
    if (/^(?:当前位置|您现在的位置|所在位置)[:：]/i.test(line)) return true;
    if (/^(?:上一篇|下一篇|上一页|下一页|上一条|下一条|相关文章|相关阅读|相关推荐|推荐阅读|猜你喜欢|更多文章|更多内容|previous|next)[:：\s]/i.test(line) && line.length <= 120) return true;
    if (/^(?:联系电话|电话|手机|热线|服务热线|咨询热线|传真|电子邮箱|邮箱|邮箱地址|公司地址|地址|邮编|联系人|在线客服|客服电话|客服热线|QQ|微信|微信公众号|二维码)[:：\s]/i.test(line) && line.length <= 140) return true;
    if (/^(?:备案号|网站备案|ICP备案|ICP|公网安备|Copyright|版权所有|版权声明|技术支持|Powered by)[:：\s]?/i.test(line) && line.length <= 180) return true;
    if (/^[+()\d][\d\s()+-]{5,24}$/.test(line)) return true;
    if (/^(?:责任编辑|编辑|采编|审核|校对|记者|发布时间)[:：\s]/.test(line) && line.length <= 80) return true;
    if (/^\S{1,24}\s*[>»›→]\s*\S{1,24}(?:\s*[>»›→]\s*\S{1,24})+$/.test(line)) return true;
    if (title && line === title.trim()) return true;
    return false;
  };
  for (const raw of lines) {
    const line = removeInvisible(raw.replace(/[ \t]+/g, ' ')).trim();
    if (drop(line)) continue;
    if (output[output.length - 1] === line) continue;
    output.push(line);
  }
  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function readMeta(html, wanted) {
  const result = [];
  const re = /<meta\b[^>]*>/gi;
  let match;
  while ((match = re.exec(String(html || '')))) {
    const tag = match[0];
    const key = (getAttr(tag, 'name') || getAttr(tag, 'property') || getAttr(tag, 'itemprop') || '').toLowerCase();
    if (wanted.includes(key)) result.push(removeInvisible(decodeEntities(getAttr(tag, 'content'))).trim());
  }
  return result.find(Boolean) || '';
}

function firstTagText(html, tag) {
  return htmlToText(String(html || '').match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] || '');
}

function firstNodeText(root, tags) {
  let value = '';
  walk(root, node => {
    if (value || node.tag === '#text' || node._killed || !tags.includes(node.tag)) return;
    value = cleanLines(node._text || '').split('\n')[0] || '';
  });
  return value;
}

function firstFieldText(root, fieldRe) {
  let value = '';
  walk(root, node => {
    if (value || node.tag === '#text' || node._killed) return;
    const attrs = `${getAttr(node.attrs, 'class')} ${getAttr(node.attrs, 'id')} ${getAttr(node.attrs, 'rel')} ${getAttr(node.attrs, 'itemprop')}`;
    if (fieldRe.test(attrs)) {
      value = removeInvisible(decodeEntities(node._text || '')).replace(/\s+/g, ' ').trim();
    }
  });
  return value;
}

function readPublished(raw, root) {
  const visibleValue = firstFieldText(root, /(?:^|[\s_-])(?:art-date|publish(?:ed)?|date|time|日期|发布时间)(?:[\s_-]|$)/i);
  if (visibleValue) return visibleValue;
  const metaValue = readMeta(raw, ['article:published_time', 'datepublished', 'pubdate', 'date']);
  if (metaValue) return metaValue;
  const match = String(raw || '').match(/<time\b([^>]*)>([\s\S]*?)<\/time>/i);
  if (!match) return '';
  return removeInvisible(decodeEntities(getAttr(match[1], 'datetime') || match[2])).replace(/\s+/g, ' ').trim();
}

export function extractReadable(html) {
  const raw = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|iframe)[\s\S]*?<\/\1>/gi, '');
  const root = parseTree(raw);
  fold(root);
  markNoise(root);
  const contentRoot = pickRoot(root);
  const rendered = [];
  for (const child of contentRoot.children || []) render(child, rendered);
  const title = firstFieldText(root, /(?:art-tit|entry-title|article-title|post-title|文章标题)/i)
    || firstNodeText(contentRoot, ['h1', 'h2'])
    || readMeta(raw, ['og:title'])
    || firstTagText(raw, 'title');
  const author = firstFieldText(root, /(?:art-auth|authName|author|byline|作者)/i)
    || readMeta(raw, ['author', 'article:author', 'dc.creator', 'creator']);
  const published = readPublished(raw, root);
  const content = cleanLines(rendered.join(''), title);
  return [
    `文章标题：${title || '未获取'}`,
    `文章正文：${content || '未获取'}`,
    `作者：${author || '未获取'}`,
    `发布日期：${published || '未获取'}`,
  ].join('\n\n').slice(0, 2 * 1024 * 1024);
}
