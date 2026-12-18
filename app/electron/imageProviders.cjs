const IMAGE_RATIOS = ['1:1', '16:9', '9:16', '3:4'];

function arkSize(ratio) {
  return ({ '1:1': '2048x2048', '16:9': '2560x1440', '9:16': '1440x2560', '3:4': '1536x2048' })[ratio] || '2048x2048';
}

function stripDataUrl(value) {
  const match = String(value || '').match(/^data:[^;]+;base64,(.+)$/s);
  return match ? match[1] : value;
}

function normalizeReferenceImages({ referenceImage = '', referenceImages = [] } = {}) {
  const list = Array.isArray(referenceImages) ? referenceImages.filter(Boolean) : [];
  if (list.length) return list;
  return referenceImage ? [referenceImage] : [];
}

function buildArkPayload({ prompt, ratio = '1:1', count = 1, referenceImage, referenceImages, model = 'doubao-seedream-3-0-t2i' }) {
  const payload = {
    model: String(model || 'doubao-seedream-3-0-t2i'),
    prompt: String(prompt || '').trim(),
    size: arkSize(ratio),
    response_format: 'url',
    watermark: false,
    n: Math.max(1, Math.min(4, Number(count) || 1)),
  };
  /* sequential_image_generation（组图开关）仅 Seedream 4.0+ 支持，3.0 会 400；不传即默认关闭 */
  const refs = normalizeReferenceImages({ referenceImage, referenceImages }).map(stripDataUrl);
  if (refs.length === 1) payload.image = refs[0];
  if (refs.length > 1) payload.image = refs;
  return payload;
}

function normalizeArkImages(body) {
  const images = Array.isArray(body?.data) ? body.data : [];
  return images.map(item => {
    const url = typeof item.url === 'string' ? item.url : '';
    const b64 = typeof item.b64_json === 'string' ? item.b64_json : '';
    if (url) return { url };
    if (b64) return { dataUrl: `data:image/png;base64,${b64}` };
    return null;
  }).filter(Boolean);
}

function buildWebUiPayload({ prompt, ratio = '1:1', count = 1, referenceImage, referenceImages, width, height }) {
  const dimensions = ({
    '1:1': [1024, 1024], '16:9': [1280, 720], '9:16': [720, 1280], '3:4': [768, 1024],
  })[ratio] || [1024, 1024];
  const w = Math.max(256, Math.min(2048, Math.round(Number(width) || dimensions[0])));
  const h = Math.max(256, Math.min(2048, Math.round(Number(height) || dimensions[1])));
  return {
    prompt: String(prompt || '').trim(),
    negative_prompt: '',
    width: w - (w % 8),
    height: h - (h % 8),
    batch_size: Math.max(1, Math.min(4, Number(count) || 1)),
    steps: 28,
    sampler_name: 'Euler a',
    cfg_scale: 7,
    ...(normalizeReferenceImages({ referenceImage, referenceImages }).length ? { init_images: normalizeReferenceImages({ referenceImage, referenceImages }).map(stripDataUrl), denoising_strength: 0.65 } : {}),
  };
}

module.exports = { IMAGE_RATIOS, arkSize, buildArkPayload, normalizeArkImages, buildWebUiPayload, normalizeReferenceImages };
