'use strict';

const ASPECT = {
  '1:1': '1:1 (Square)',
  '16:9': '16:9 (Widescreen)',
  '9:16': '9:16 (Portrait Widescreen)',
  '3:4': '3:4 (Portrait Standard)',
};

function applyImageOptions(workflow, { ratio, count } = {}) {
  const graph = structuredClone(workflow);
  const applied = { aspectRatio: '', batchSize: 0 };
  const supportedRatio = Object.hasOwn(ASPECT, ratio);
  for (const node of Object.values(graph)) {
    const label = String(node?.class_type || node?.type || '');
    const inputs = node?.inputs || {};
    if (supportedRatio && /resolution|selector/i.test(label) && typeof inputs.aspect_ratio === 'string') {
      inputs.aspect_ratio = /^\d+:\d+$/.test(inputs.aspect_ratio) ? ratio : ASPECT[ratio];
      applied.aspectRatio = inputs.aspect_ratio;
    }
    if (supportedRatio && /^empty\w*latentimage$/i.test(label)
      && Number.isFinite(inputs.width) && inputs.width > 0 && Number.isFinite(inputs.height) && inputs.height > 0) {
      const [width, height] = ratio.split(':').map(Number);
      const scale = Math.max(1, Math.round(Math.sqrt(inputs.width * inputs.height / (width * height)) / 8)) * 8;
      inputs.width = width * scale;
      inputs.height = height * scale;
      applied.aspectRatio ||= ratio;
    }
    if (/latent/i.test(label) && Number.isFinite(Number(count)) && typeof inputs.batch_size === 'number') {
      inputs.batch_size = Math.max(1, Math.floor(count));
      applied.batchSize = inputs.batch_size;
    }
  }
  return { workflow: graph, applied };
}
module.exports = { ASPECT, applyImageOptions };
