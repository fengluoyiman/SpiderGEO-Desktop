export const MAX_IMAGE_COUNT = 20;

function clampCount(value) {
  return Math.max(1, Math.min(MAX_IMAGE_COUNT, Math.floor(Number(value)) || 1));
}

function splitBlocks(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean);
}

/** 读取提示词产出的自然分页。普通文章继续使用段落拆分。 */
function pageBlocks(input) {
  const pages = [];
  const introduction = [];
  let current;
  for (const line of String(input.content || '').replace(/\r/g, '').split('\n')) {
    const heading = line.trim().replace(/^\*\*|\*\*$/g, '');
    if (/^(?:#{1,6}\s*)?(?:第\s*[\d一二三四五六七八九十]+\s*[页张幅]|(?:page|slide)\s+\d+|P\d+)(?:$|[\s｜|：:、.．\-—（(])/i.test(heading)) {
      current = [];
      pages.push(current);
    } else if (current && /^(?:#{1,6}\s*)?(?:发布文案|发布正文|发布配文|配文|话题|标签|hashtags)(?:$|[：:])/i.test(heading)) {
      current = null;
    }
    if (current) current.push(line);
    else if (!pages.length) introduction.push(line);
  }
  return pages.map(lines => ({
    source: input.source || '上游内容',
    content: lines.join('\n').trim(),
    context: introduction.join('\n').trim(),
    inputIds: input.id ? [input.id] : [],
  }));
}

export function planImageScenes(inputs, count = 1) {
  const total = clampCount(count);
  const list = Array.isArray(inputs) ? inputs.filter(item => String(item?.content || '').trim()) : [];
  const sceneInputs = list.filter(item => !/品牌|视觉参考|图片.*(?:素材|分析)|内容结构分析/.test(item.role || ''));
  const pages = sceneInputs.flatMap(pageBlocks);
  if (pages.length) {
    return Array.from({ length: total }, (_, index) => ({
      ...pages[Math.min(index, pages.length - 1)],
      index: index + 1,
      total,
      role: '逐页图文内容',
    }));
  }
  const blocks = sceneInputs.flatMap(item => splitBlocks(item.content).map(content => ({
    source: item.source || '上游内容',
    role: item.role || '参考素材',
    content,
  })));
  if (!blocks.length) {
    return Array.from({ length: total }, (_, index) => ({
      index: index + 1,
      total,
      source: '图片节点直接指令',
      role: '用户直接图片指令',
      content: '',
    }));
  }
  const scenes = Array.from({ length: total }, () => []);
  blocks.forEach((block, index) => {
    const bucket = Math.min(total - 1, Math.floor(index * total / blocks.length));
    scenes[bucket].push(block);
  });
  return scenes.map((items, index) => {
    const fallback = blocks[Math.min(index, blocks.length - 1)];
    const selected = items.length ? items : [fallback];
    return {
      index: index + 1,
      total,
      source: [...new Set(selected.map(item => item.source))].join('、'),
      role: '文章连续场景',
      content: selected.map(item => item.content).join('\n\n'),
      inputIds: sceneInputs.map(item => item.id).filter(Boolean),
    };
  });
}

export function expectedImageCount(value) {
  return clampCount(value);
}

export function mergeImageResults(results, expected) {
  const list = Array.isArray(results) ? results.filter(Boolean) : [];
  const count = clampCount(expected);
  if (list.length < count) {
    throw new Error(`图片服务只返回 ${list.length} 张，目标为 ${count} 张`);
  }
  return list.slice(0, count).map((item, index) => ({ ...item, sceneIndex: item.sceneIndex || index + 1, sceneTotal: item.sceneTotal || count }));
}
