export const REFERENCE_IMAGE_ANALYSIS_PROMPT = `请分析这张参考图片，并严格只返回 JSON，不要 Markdown 代码块，不要解释。
字段要求：
{
  "composition": "版式与构图：主体位置、景别、视角、留白、层级、对齐和视觉动线",
  "style": "视觉风格：媒介、质感、光线、氛围、专业/商业/生活方式等",
  "palette": "配色：主色、辅助色、明暗和饱和度",
  "typography": "字体及文字排版特征；图片没有文字时写‘图片未包含可识别文字’",
  "aspectRatio": "图片比例，格式为 W:H，例如 16:9",
  "prompt": "一段可直接用于图片生成的中文提示词，完整复述可迁移的构图、风格、配色、文字排版和比例特征；不要虚构图片中不存在的品牌、文字或事实"
}
所有字段都必须是字符串。分析只能依据图片本身。`;

function text(value) {
  return String(value == null ? '' : value).trim();
}

function parseJsonText(raw) {
  const value = text(raw).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!value) throw new Error('视觉模型返回为空');
  try { return JSON.parse(value); } catch { throw new Error('视觉模型返回不是有效 JSON'); }
}

function normalizeRatio(value) {
  const match = text(value).match(/(\d{1,3})\s*[:：/]\s*(\d{1,3})/);
  if (!match) return '';
  const width = Number(match[1]); const height = Number(match[2]);
  if (!width || !height || width > 100 || height > 100) return '';
  return `${width}:${height}`;
}

export function normalizeReferenceAnalysis(value) {
  const source = value && typeof value === 'object' ? value : {};
  const result = {
    composition: text(source.composition),
    style: text(source.style),
    palette: text(source.palette),
    typography: text(source.typography) || '图片未包含可识别文字',
    aspectRatio: normalizeRatio(source.aspectRatio),
    prompt: text(source.prompt),
  };
  if (!result.composition || !result.style || !result.palette || !result.prompt) {
    throw new Error('视觉分析结果缺少构图、风格、配色或可用提示词');
  }
  return result;
}

export function parseReferenceAnalysis(raw) {
  return normalizeReferenceAnalysis(parseJsonText(raw));
}

export function buildReferencePrompt(analysis) {
  const result = normalizeReferenceAnalysis(analysis);
  return result.prompt;
}
