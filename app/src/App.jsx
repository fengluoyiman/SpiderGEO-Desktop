import { localFileUrl } from './localFileUrl.mjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, MiniMap,
  applyNodeChanges, applyEdgeChanges, addEdge, useReactFlow, ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { buildSystemPrompt, buildGenUserPrompt, buildImagePrompt, buildMetaPrompt, kbText, selectRelevantKb } from './prompts.mjs';
import {
  ARTICLE_ANGLES, buildOutlinePrompt, parseOutlineJson, formatOutlineForWriting,
  auditGeoArticle, articleTargetWords, buildRefinePrompt,
} from './articlePipeline.mjs';
import { buildNodeInput, collectConnectedNodes, resolveNodeReferences, summarizeNodeInputs, uniqueInputs } from './workflowInputs.mjs';
import { expectedImageCount, mergeImageResults, planImageScenes } from './imageTasks.mjs';
import { buildDetectReport } from './detectAnalysis.mjs';
import { buildJudgePrompt, normalizeJudgeResult } from './judgeSchema.mjs';
import { ratioSize, splitPages, RATIOS } from './pagination.mjs';
import { renderArticleHtml, renderImagePageHtml, deriveTitle } from './exportTemplate.mjs';
import { renderArticleHtmlWithImages } from './imageTemplate.mjs';
import { extractReadable } from './extract.mjs';
import { readUploadText } from './importText.mjs';
import { defaultStore, newBrand, seedWorkflow, migrateWorkflow, imageNodeData, uid } from './seed.js';
import { useWorkflowHistory } from './useWorkflowHistory.mjs';
import { initializeWorkflows, editWorkflow, appendResult } from './workflowStore.mjs';
import { buildImagePresets, migrateImagePresetSelections, selectedImagePreset } from './presets.mjs';
import { SYSTEM_RULES, importRules } from './rules.mjs';
import { DEFAULT_CONTENT_PROFILE_ID, SYSTEM_CONTENT_PROFILES, buildContentProfiles, selectedContentProfile, profileTemperature, isGeoProfile } from './contentProfiles.mjs';
import { normalizeLlmSettings, syncActiveLlm, llmProfileFor, llmHasKey } from './llmProfiles.mjs';
import Sidebar from './Sidebar.jsx';
import { SettingsModal, KbModal, ExportModal, NewBrandModal } from './modals.jsx';
import PresetLibraryModal from './PresetLibraryModal.jsx';
import ContentProfileModal from './ContentProfileModal.jsx';
import RuleModal from './RuleModal.jsx';
import AgentPanel from './AgentPanel.jsx';
import ArticleEditorModal from './ArticleEditorModal.jsx';
import AssetLibraryModal from './AssetLibraryModal.jsx';
import { buildAgentPlannerPrompt, parseAgentPlan, validateAgentPlan } from './agentPlanner.mjs';
import { NodeCtx, nodeTypes } from './nodes.jsx';

const MonitorPanel = React.lazy(() => import('./MonitorPanel.jsx'));

/* 浏览器直开（无 Electron）时的兜底 API，方便本地预览构建产物 */
const api = window.geoApi || {
  storeGet: async () => null,
  storeSave: async () => {},
  llmChat: async () => { throw new Error('浏览器预览模式不支持调用模型，请以 Electron 方式运行'); },
  llmChatStream: async () => { throw new Error('浏览器预览模式不支持调用模型，请以 Electron 方式运行'); },
  fetchUrl: async () => { throw new Error('浏览器预览模式不支持抓取链接（CORS），请以 Electron 方式运行'); },
  saveArtifact: async () => { throw new Error('浏览器预览模式不支持保存'); },
  exportPdf: async () => { throw new Error('浏览器预览模式不支持导出'); },
  exportImage: async () => { throw new Error('浏览器预览模式不支持导出'); },
  openFolder: () => {},
  chooseBrandOutputDir: async () => { throw new Error('浏览器预览模式不支持选择保存目录'); },
  generateImage: async () => { throw new Error('浏览器预览模式不支持图片生成，请以 Electron 方式运行'); },
  readImageDataUrl: async () => { throw new Error('浏览器预览模式不支持读取本地图片'); },
  saveReferenceImage: async () => { throw new Error('浏览器预览模式不支持保存参考图'); },
  analyzeReferenceImage: async () => { throw new Error('浏览器预览模式不支持分析参考图'); },
  exportPreset: async () => { throw new Error('浏览器预览模式不支持导出预设'); },
  runComfyWorkflow: async () => { throw new Error('浏览器预览模式不支持连接 ComfyUI'); },
  parseDocx: async () => { throw new Error('浏览器预览模式不支持解析 Word 文档，请以 Electron 方式运行'); },
};

const safeBrandDir = name => (name || '默认').replace(/[\\/:*?"<>|]/g, '_');

function AppInner() {
  const [store, setStore] = useState(null);
  const [loadError, setLoadError] = useState('');
  const brandId = store?.activeBrand;
  const workflowId = store?.activeWorkflow?.[brandId];
  const graph = store?.workflowLists[brandId]?.find(w => w.id === workflowId);
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const editGraph = useCallback(edit => {
    setStore(current => editWorkflow(current, brandId, workflowId, edit));
  }, [brandId, workflowId]);
  const setNodes = useCallback(change => editGraph(w => ({
    ...w, nodes: typeof change === 'function' ? change(w.nodes) : change,
  })), [editGraph]);
  const setEdges = useCallback(change => editGraph(w => ({
    ...w, edges: typeof change === 'function' ? change(w.edges) : change,
  })), [editGraph]);
  const onNodesChange = useCallback(changes => setNodes(ns => applyNodeChanges(changes, ns)), [setNodes]);
  const onEdgesChange = useCallback(changes => setEdges(es => applyEdgeChanges(changes, es)), [setEdges]);
  const [toasts, setToasts] = useState([]);
  const [modal, setModal] = useState(null); // {type, nodeId?, draftBrand?}
  const [menu, setMenu] = useState(null);  // {x, y, flow:{x,y}}
  const [subOpen, setSubOpen] = useState(false); // 右键菜单"添加节点"子菜单
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [presetModal, setPresetModal] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [monitorSessions, setMonitorSessions] = useState([]);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentMessages, setAgentMessages] = useState([]);
  const [agentPlan, setAgentPlan] = useState(null);
  const [nodeMenu, setNodeMenu] = useState(null);
  const [imageMenu, setImageMenu] = useState(null);
  const [connectMenu, setConnectMenu] = useState(null);
  const [mentionQuery, setMentionQuery] = useState('');
  const { screenToFlowPosition } = useReactFlow();

  /* brand 引用稳定性：依赖收紧到 activeBrand/brands 数组本身——
     保存链只更新 workflows（brands 数组引用不变），brand 不重建，Context 不失效 */
  const workflowItems = store?.workflowLists?.[store.activeBrand] || [];
  const activeWorkflowId = store?.activeWorkflow?.[store.activeBrand] || workflowItems[0]?.id;
  const brand = useMemo(
    () => (store ? store.brands.find(b => b.id === store.activeBrand) : null),
    [store && store.activeBrand, store && store.brands],
  );

  const toast = useCallback((msg) => {
    const id = Date.now() + Math.random();
    setToasts(ts => [...ts, { id, msg }]);
    setTimeout(() => setToasts(ts => ts.filter(t => t.id !== id)), 3000);
  }, []);

  /* nodes/edges 的 ref 镜像：让节点回调函数不依赖数组本身，保持 Context 值稳定，
     避免拖动节点时全画布节点组件连环重渲染（卡顿主因之一） */
  const nodesRef = useRef(nodes); nodesRef.current = nodes;
  const edgesRef = useRef(edges); edgesRef.current = edges;
  const saveArtifactRef = useRef(null);

  /* ── 初始化 ── */
  useEffect(() => {
    api.storeGet().then(d => {
      const seed = defaultStore();
      const savedWorkflows = [
        ...Object.values(d?.workflows || {}),
        ...Object.values(d?.workflowLists || {}).flatMap(list => list || []),
      ];
      const initialPresets = buildImagePresets({
        presets: d?.settings?.presets || [], rules: d?.settings?.rules || [],
        legacyPairs: savedWorkflows.flatMap(workflow => (workflow?.nodes || []).filter(node => node?.type === 'img').map(node => node.data || {})),
      });
      seed.settings.presets = initialPresets;
      seed.settings.rules = SYSTEM_RULES;
      seed.settings.contentProfiles = SYSTEM_CONTENT_PROFILES;
      const hasData = d && (d.brands?.length || d.settings?.llm || d.settings?.llms?.length);
      const savedSettings = d?.settings || {};
      const llmState = normalizeLlmSettings({
        llms: d?.settings?.llms,
        activeLlmId: d?.settings?.activeLlmId,
        llm: { ...seed.settings.llm, ...(d?.settings?.llm || {}) },
      });
      const s = hasData ? {
        settings: {
          ...seed.settings,
          ...savedSettings,
          llm: llmState.llm,
          llms: llmState.llms,
          activeLlmId: llmState.activeLlmId,
          image: { ...seed.settings.image, ...savedSettings.image },
          ui: { ...seed.settings.ui, ...savedSettings.ui },
          presets: initialPresets,
          rules: [...SYSTEM_RULES, ...importRules(savedSettings.rules || []).filter(rule => !rule.system)],
          contentProfiles: buildContentProfiles({
            profiles: savedSettings.contentProfiles || [],
            presets: savedSettings.presets || [],
            rules: savedSettings.rules || [],
            legacyPairs: savedWorkflows.flatMap(workflow => (workflow?.nodes || []).filter(node => node?.type === 'gen').map(node => node.data || {})),
          }),
        },
        brands: (d.brands?.length ? d.brands : seed.brands).map(item => ({ outputDir: '', ...item, assets: Array.isArray(item.assets) ? item.assets : [] })),
        workflows: Object.fromEntries(Object.entries({ ...seed.workflows, ...(d.workflows || {}) }).map(([brandId, workflow]) => [brandId, migrateImagePresetSelections(migrateWorkflow(workflow), { presets: initialPresets, rules: savedSettings.rules || [] })])),
        workflowLists: Object.fromEntries(
          Object.entries(d.workflowLists || Object.fromEntries(Object.entries(d.workflows || seed.workflows).map(([brandId, wf]) => [brandId, [{ id: 'wf-default', name: '默认工作流', ...wf }]])))
            .map(([brandId, list]) => [brandId, (list || []).map(item => migrateImagePresetSelections(migrateWorkflow(item), { presets: initialPresets, rules: savedSettings.rules || [] }))]),
        ),
        activeWorkflow: d.activeWorkflow || Object.fromEntries((d.brands || seed.brands).map(b => [b.id, 'wf-default'])),
        activeBrand: d.brands?.length ? (d.activeBrand || d.brands[0].id) : seed.activeBrand,
      } : seed;
      setStore(initializeWorkflows(s));
    }).catch(error => setLoadError(String(error.message || error)));
  }, []);

  useEffect(() => {
    const theme = store?.settings?.ui?.theme || 'light';
    document.documentElement.dataset.theme = theme;
  }, [store?.settings?.ui?.theme]);

  // 每次修改直接更新对应画布，仅磁盘写入防抖。关窗时等最后一次写入完成。
  const storeRef = useRef(null); storeRef.current = store;
  const storeTimer = useRef();
  const flushStore = useCallback(async () => {
    clearTimeout(storeTimer.current);
    if (storeRef.current) await api.storeSave(storeRef.current);
  }, []);
  useEffect(() => {
    if (!store) return;
    storeTimer.current = setTimeout(() => flushStore().catch(err => toast('保存失败：' + err.message)), 400);
    return () => clearTimeout(storeTimer.current);
  }, [store, flushStore, toast]);
  useEffect(() => api.onBeforeClose?.(flushStore), [flushStore]);

  const { scheduleCommit, scheduleTextCommit, resetHistory: clearHistory, undo, redo } =
    useWorkflowHistory(nodes, nodesRef, edgesRef, editGraph, toast);
  const resetHistory = useCallback(() => {
    clearHistory();
    setAgentPlan(null);
    setAgentMessages([]);
  }, [clearHistory]);
  const onNodeDragStop = scheduleCommit;

  const mutateStore = useCallback(fn => {
    setStore(s => {
      if (!s) return s;
      const c = {
        ...s,
        settings: { ...s.settings, llm: { ...s.settings.llm }, llms: (s.settings.llms || []).map(profile => ({ ...profile })), image: { ...s.settings.image }, presets: [...(s.settings.presets || [])], rules: [...(s.settings.rules || [])], contentProfiles: [...(s.settings.contentProfiles || [])] },
        brands: s.brands.map(b => b.id === s.activeBrand ? { ...b, kb: [...(b.kb || [])] } : b),
        workflows: { ...s.workflows },
        workflowLists: Object.fromEntries(Object.entries(s.workflowLists || {}).map(([id, list]) => [id, [...list]])),
        activeWorkflow: { ...(s.activeWorkflow || {}) },
      };
      fn(c);
      syncActiveLlm(c.settings);
      return c;
    });
  }, []);

  /* ── 节点操作 ── */
  const isCurrentCanvas = useCallback(() => {
    const latest = storeRef.current;
    return latest?.activeBrand === brandId && latest.activeWorkflow[brandId] === workflowId;
  }, [brandId, workflowId]);

  const updateNodeData = useCallback((id, patch) => {
    const profiles = storeRef.current?.settings.contentProfiles;
    const update = list => list.map(n => {
      if (n.id !== id) return n;
      const data = { ...n.data, ...patch };
      if (n.type === 'gen' && !patch.state && ('result' in patch || 'words' in patch || 'profileId' in patch)) {
        const profile = selectedContentProfile({ profiles, id: data.profileId });
        data.geoAudit = data.result?.trim() ? auditGeoArticle(data.result, {
          targetWords: articleTargetWords(data.result, data.words), isGeo: isGeoProfile(profile),
        }) : null;
      }
      return { ...n, data };
    });
    if (isCurrentCanvas()) {
      if (patch.state) nodesRef.current = update(nodesRef.current);
      scheduleTextCommit();
    }
    setNodes(update);
  }, [setNodes, scheduleTextCommit, isCurrentCanvas]);

  const addResult = useCallback((source, type, data, offset = 390) => {
    const result = {
      id: uid('n'), type, position: { x: source.position.x + offset, y: source.position.y },
      data: { ...data, sourceNodeId: source.id },
    };
    const edge = { id: uid('e'), source: source.id, target: result.id };
    editGraph(w => appendResult(w, result, edge));
    if (isCurrentCanvas()) scheduleCommit();
  }, [editGraph, isCurrentCanvas, scheduleCommit]);

  const deleteNode = useCallback(id => {
    setNodes(nds => nds.filter(n => n.id !== id));
    setEdges(eds => eds.filter(e => e.source !== id && e.target !== id));
    scheduleCommit();
  }, [setNodes, setEdges, scheduleCommit]);

  const addNode = useCallback((type, flowPos) => {
    const defaults = {
      kb: {},
      text: { content: '' },
      gen: { topic: '', words: 800, count: 1, format: 'Markdown', state: 'idle', result: '', profileId: DEFAULT_CONTENT_PROFILE_ID },
      link: { url: '', state: 'idle', content: '' },
      structure: { state: 'idle', result: '', error: '' },
      'image-structure': { state: 'idle', result: '', prompt: '', error: '' },
      img: imageNodeData(),
      detect: { platforms: ['doubao'], questions: '', brandKeywords: '', competitors: '', state: 'idle', progress: null, results: [], screenshots: [], report: '', error: '' },
    }[type] || {};
    setNodes(nds => [...nds, { id: uid('n'), type, position: flowPos, data: defaults }]);
    scheduleCommit();
    toast(`已添加${NODE_LABEL[type]}（按 Delete 键可删除选中节点）`);
  }, [setNodes, scheduleCommit, toast]);

  /* ── 上游内容收集（读 ref，函数保持稳定引用） ── */
  const referenceNodes = useMemo(() => nodes.map(n => {
    const label = n.data?.label || ({ kb: '知识库', text: '文本', link: '行业链接', gen: '文本生成', 'text-result': '文本结果', structure: '内容结构分析', 'image-structure': '图片结构分析', img: '图片生成', 'image-result': '图片结果' }[n.type] || n.type);
    const content = n.type === 'kb' ? kbText(brand) : (n.data?.content || n.data?.result || n.data?.url || '');
    return { id: n.id, type: n.type, label, preview: String(content).replace(/\s+/g, ' ').slice(0, 100) };
  }), [nodes, brand]);
  const collectInputs = useCallback((id) => uniqueInputs(
    collectConnectedNodes(nodesRef.current, edgesRef.current, id)
      .map(node => buildNodeInput(node, brandRef.current))
      .filter(Boolean),
  ), []);
  const brandRef = useRef(null); brandRef.current = brand;
  const addAsset = useCallback(asset => {
    const record = { id: uid('asset'), createdAt: new Date().toISOString(), ...asset };
    mutateStore(s => {
      s.brands = s.brands.map(item => item.id === brandId
        ? { ...item, assets: [record, ...(item.assets || [])] } : item);
    });
    return record;
  }, [mutateStore, brandId]);

  const useAsset = useCallback(asset => {
    if (!asset) return;
    const position = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    if (asset.kind === 'image') {
      setNodes(current => [...current, {
        id: uid('n'), type: 'img', position,
        data: imageNodeData({ assetId: asset.id, assetPath: asset.path, referencePath: asset.path }),
      }]);
      toast('已把图片素材加入画布');
    } else {
      setNodes(current => [...current, {
        id: uid('n'), type: 'text', position,
        data: { content: `【素材：${asset.name || '文本素材'}】\n\n${asset.content || ''}`, sourceAssetId: asset.id },
      }]);
      toast('已把文本素材加入画布');
    }
    scheduleCommit();
    setModal(null);
  }, [screenToFlowPosition, setNodes, scheduleCommit, toast]);

  const ensureBrandOutputDir = useCallback(async () => {
    const current = brandRef.current;
    if (!current) return null;
    if (current.outputDir) return current.outputDir;
    const selected = await api.chooseBrandOutputDir('');
    if (!selected) { toast(`品牌“${current.name}”尚未选择保存文件夹`); return null; }
    mutateStore(s => { s.brands = s.brands.map(b => b.id === current.id ? { ...b, outputDir: selected } : b); });
    toast(`已设置“${current.name}”的产物保存文件夹`);
    return selected;
  }, [mutateStore, toast]);


  /* ── 生成执行（流式：首个 chunk 一到就开始打字，避免长等待的"假死"感） ── */
  const runStructure = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    const inputs = collectInputs(id);
    if (!inputs.length) return toast('请先连接包含文章内容的上游节点');
    updateNodeData(id, { state: 'running', result: '', error: '' });
    try {
      const { id: llmId } = llmProfileFor(storeRef.current?.settings, node.data?.llmId);
      const sourceText = inputs.map(item => `【${item.source}】\n${item.content}`).join('\n\n');
      const raw = await api.llmChat([
        { role: 'system', content: '你是严谨的内容结构分析师，只分析输入内容的结构，不改写原文，不补造事实。' },
        { role: 'user', content: `请分析以下内容的结构，输出：1.文章主题与核心结论；2.标题层级；3.段落/模块功能；4.问答、证据、案例和行动建议等要素；5.可优化的结构问题。请用清晰的 Markdown 标题和列表回答。\n\n${sourceText}` },
      ], { temperature: 0.2, maxTokens: 2200, llmId });
      updateNodeData(id, { state: 'done', result: String(raw || '').trim(), error: '' });
      toast('内容结构分析完成');
    } catch (err) {
      updateNodeData(id, { state: 'error', error: String(err.message || err).slice(0, 220) });
      toast('结构分析失败：' + String(err.message || err).slice(0, 160));
    }
  }, [collectInputs, updateNodeData, toast]);

  const runImageStructure = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    const source = collectConnectedNodes(nodesRef.current, edgesRef.current, id).find(item => item.type === 'img' || item.type === 'image-result');
    const imagePath = source?.type === 'img'
      ? (source.data?.assetPath || source.data?.referencePath)
      : source?.data?.images?.[0]?.path;
    if (!imagePath) return toast('请先连接包含图片的图片节点或图片结果节点');
    updateNodeData(id, { state: 'running', result: '', error: '' });
    try {
      const { id: llmId } = llmProfileFor(storeRef.current?.settings, node.data?.llmId);
      const analysis = await api.analyzeReferenceImage(imagePath, { llmId });
      const result = `# 图片结构分析\n\n- 构图：${analysis.composition}\n- 风格：${analysis.style}\n- 配色：${analysis.palette}\n- 文字区域：${analysis.typography}\n- 比例：${analysis.aspectRatio || '未识别'}\n\n## 生成提示词\n${analysis.prompt}`;
      updateNodeData(id, { state: 'done', result, prompt: analysis.prompt, analysis, error: '' });
      toast('图片结构分析完成');
    } catch (err) {
      updateNodeData(id, { state: 'error', error: String(err.message || err).slice(0, 220) });
      toast('图片结构分析失败：' + String(err.message || err).slice(0, 160));
    }
  }, [updateNodeData, toast]);

  const streamLlmText = useCallback((messages, { llmId, temperature, maxTokens, onDelta } = {}) => new Promise((resolve, reject) => {
    let acc = '';
    let settled = false;
    api.llmChatStream(messages, {
      llmId,
      temperature,
      maxTokens,
      onChunk: delta => {
        acc += delta;
        if (onDelta) onDelta(acc);
      },
      onDone: () => {
        if (settled) return;
        settled = true;
        resolve(acc);
      },
      onError: msg => {
        if (settled) return;
        settled = true;
        reject(Object.assign(new Error(msg || '流式生成中断'), { partial: acc }));
      },
    }).catch(err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  }), []);

  const runNode = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    const { id: llmId, profile: llmProfile } = llmProfileFor(storeRef.current?.settings, node.data?.llmId);
    if (!llmHasKey(llmProfile)) {
      toast(llmProfile ? `模型「${llmProfile.name || llmProfile.model || llmId}」未配置 API Key，请先在「设置」中填写` : '未配置模型 API Key，请先在「设置」中填写');
      setModal({ type: 'settings' });
      return;
    }
    const requirement = node.data.requirement || '';
    try {
      const referenced = resolveNodeReferences({
        requirement, references: referenceNodes, nodes: nodesRef.current, brand: brandRef.current, targetId: id,
      });
      const kbIds = new Set(nodesRef.current.filter(n => n.type === 'kb').map(n => n.id));
      // 品牌资料由 selectRelevantKb 统一选择，连线和 @ 引用不再附带全量副本。
      const inputs = uniqueInputs([...collectInputs(id), ...referenced]).filter(input => !kbIds.has(input.id));
      const inputSummary = summarizeNodeInputs(inputs);
      if (node.type !== 'gen') throw new Error('当前节点不支持文本生成');

      const profile = selectedContentProfile({
        profiles: storeRef.current.settings.contentProfiles || SYSTEM_CONTENT_PROFILES,
        id: node.data.profileId,
        presetId: node.data.presetId,
        ruleId: node.data.ruleId,
        presets: storeRef.current.settings.presets || [],
        rules: storeRef.current.settings.rules || [],
      });
      const geoMode = isGeoProfile(profile);
      const genMode = node.data.genMode === 'fast' ? 'fast' : 'refined';
      const autoRefine = node.data.autoRefine !== false;
      const count = Math.max(1, Math.min(5, Number(node.data.count) || 1));
      const targetWords = Math.max(100, Number(node.data.words) || 800);
      const temperature = profileTemperature(profile);
      const kbSelection = selectRelevantKb(brandRef.current, `${node.data.topic || ''} ${requirement}`);
      const knowledge = kbSelection.text;
      const systemPrompt = buildSystemPrompt(brandRef.current);

      updateNodeData(id, { state: 'running', result: '', error: '', geoAudit: null, stageText: genMode === 'refined' ? '步骤 1/3：抽取事实与规划大纲…' : '正在生成文章…' });

      const articles = [];
      let lastOutline = null;
      for (let idx = 0; idx < count; idx++) {
        const prefix = count > 1 ? `（第 ${idx + 1}/${count} 篇）` : '';
        const angle = count > 1 ? ARTICLE_ANGLES[idx % ARTICLE_ANGLES.length] : '';
        let outlineText = '';

        if (genMode === 'refined') {
          updateNodeData(id, { state: 'running', stageText: `步骤 1/3：抽取事实与规划 GEO 大纲${prefix}…` });
          try {
            const outlineRaw = await api.llmChat([
              { role: 'system', content: '你是严谨的 GEO 内容架构师，只输出严格合法的 JSON 对象，不编造任何事实。' },
              {
                role: 'user',
                content: buildOutlinePrompt({
                  topic: node.data.topic,
                  words: targetWords,
                  format: node.data.format,
                  knowledge,
                  inputs,
                  profile,
                  userInstruction: requirement,
                  angle,
                }),
              },
            ], { temperature: 0.2, maxTokens: 2200, llmId });
            const parsedOutline = parseOutlineJson(outlineRaw);
            if (parsedOutline) {
              lastOutline = parsedOutline;
              outlineText = formatOutlineForWriting(parsedOutline);
            }
          } catch {
            // 大纲规划失败时优雅降级为直写，不阻断主生成链路
            outlineText = '';
          }
        }

        updateNodeData(id, {
          state: 'running',
          stageText: genMode === 'refined' ? `步骤 2/3：按大纲撰写正文${prefix}…` : `正在生成正文${prefix}…`,
        });

        const userPrompt = buildGenUserPrompt({
          topic: node.data.topic,
          words: targetWords,
          count: 1,
          format: node.data.format,
          knowledge,
          inputs,
          contentRule: profile?.contentRule,
          profileInstruction: profile?.instruction,
          outputStructure: profile?.outputStructure,
          userInstruction: requirement,
          outline: outlineText,
          angle,
          includeGeoExample: geoMode,
        });

        let lastFlush = 0;
        const drafted = await streamLlmText(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          {
            llmId,
            temperature,
            onDelta: currentAcc => {
              const now = performance.now();
              if (now - lastFlush > 220) {
                lastFlush = now;
                const preview = articles.length
                  ? [...articles.map((item, i) => `=== 第 ${i + 1} 篇 ===\n\n${item}`), `=== 第 ${idx + 1} 篇 ===\n\n${currentAcc}`].join('\n\n')
                  : currentAcc;
                updateNodeData(id, { result: preview, state: 'running' });
              }
            },
          },
        );
        if (!drafted.trim()) throw new Error('模型返回内容为空');
        articles.push(drafted.trim());
      }

      let finalResult = articles.length > 1
        ? articles.map((item, i) => `=== 第 ${i + 1} 篇 ===\n\n${item}`).join('\n\n')
        : articles[0];

      let audit = auditGeoArticle(finalResult, { targetWords: targetWords * articles.length, isGeo: geoMode });

      // Step 3：精写模式下，如果命中高危问题且评分偏低，自动执行一次低温度定向精修
      if (genMode === 'refined' && autoRefine && articles.length === 1 && audit.score < 75 && audit.issues.some(item => item.severity === 'high')) {
        updateNodeData(id, { state: 'running', result: finalResult, geoAudit: audit, stageText: `步骤 3/3：GEO 评分 ${audit.score}，正在自动定向精修…` });
        try {
          const refinePrompt = buildRefinePrompt({
            article: finalResult,
            audit,
            knowledge,
            profile,
            userInstruction: requirement,
          });
          let lastFlush = 0;
          const refined = await streamLlmText(
            [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: refinePrompt },
            ],
            {
              llmId,
              temperature: 0.2,
              onDelta: currentAcc => {
                const now = performance.now();
                if (now - lastFlush > 220) {
                  lastFlush = now;
                  updateNodeData(id, { result: currentAcc, state: 'running' });
                }
              },
            },
          );
          if (refined.trim()) {
            finalResult = refined.trim();
            audit = auditGeoArticle(finalResult, { targetWords, isGeo: geoMode });
          }
        } catch {
          // 精修失败保留初稿，避免丢失已生成内容
        }
      }

      updateNodeData(id, { state: 'done', result: finalResult, geoAudit: audit, outline: lastOutline, stageText: '', error: '' });
      addResult(node, 'text-result', { content: finalResult });
      const kbHint = kbSelection.truncated ? `｜知识库已按主题精选 ${kbSelection.usedCount}/${kbSelection.totalCount} 条` : '';
      toast(`生成完成｜GEO 评分 ${audit.score}（${audit.grade}）｜${inputSummary}${kbHint}`);
    } catch (err) {
      updateNodeData(id, { state: 'error', stageText: '', error: String(err.message || err).slice(0, 220),
        ...(err.partial && Number(node.data.count || 1) === 1 ? { result: err.partial } : {}),
      });
      toast('生成失败：' + String(err.message || err).slice(0, 200));
    }
  }, [collectInputs, updateNodeData, toast, addResult, referenceNodes, streamLlmText]);

  const refineNode = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    if (!node || !node.data?.result?.trim()) return toast('暂无可精修的文章内容');
    const previousResult = node.data.result;
    const previousAudit = node.data.geoAudit || null;
    const { id: llmId, profile: llmProfile } = llmProfileFor(storeRef.current?.settings, node.data?.llmId);
    if (!llmHasKey(llmProfile)) {
      toast('未配置模型 API Key，请先在「设置」中填写');
      setModal({ type: 'settings' });
      return;
    }
    try {
      const profile = selectedContentProfile({
        profiles: storeRef.current.settings.contentProfiles || SYSTEM_CONTENT_PROFILES,
        id: node.data.profileId,
        presetId: node.data.presetId,
        ruleId: node.data.ruleId,
        presets: storeRef.current.settings.presets || [],
        rules: storeRef.current.settings.rules || [],
      });
      const geoMode = isGeoProfile(profile);
      const targetWords = articleTargetWords(previousResult, node.data.words);
      const currentAudit = auditGeoArticle(previousResult, { targetWords, isGeo: geoMode });
      const kbSelection = selectRelevantKb(brandRef.current, `${node.data.topic || ''} ${node.data.requirement || ''}`);
      updateNodeData(id, { state: 'running', stageText: '正在按 GEO 质检清单定向精修…', error: '' });
      let lastFlush = 0;
      const refined = await streamLlmText(
        [
          { role: 'system', content: buildSystemPrompt(brandRef.current) },
          {
            role: 'user',
            content: buildRefinePrompt({
              article: previousResult,
              audit: currentAudit,
              knowledge: kbSelection.text,
              profile,
              userInstruction: node.data.requirement || '',
            }),
          },
        ],
        {
          llmId,
          temperature: 0.2,
          onDelta: currentAcc => {
            const now = performance.now();
            if (now - lastFlush > 220) {
              lastFlush = now;
              updateNodeData(id, { result: currentAcc, state: 'running' });
            }
          },
        },
      );
      if (!refined.trim()) throw new Error('精修返回内容为空');
      const nextAudit = auditGeoArticle(refined.trim(), { targetWords, isGeo: geoMode });
      updateNodeData(id, { state: 'done', result: refined.trim(), geoAudit: nextAudit, stageText: '', error: '' });
      toast(`精修完成｜GEO 评分 ${currentAudit.score} → ${nextAudit.score}（${nextAudit.grade}）`);
    } catch (err) {
      /* 精修中途网络中断或失败时还原原稿，防止半截流式内容覆盖已完成文章 */
      updateNodeData(id, { state: 'error', result: previousResult, geoAudit: previousAudit, stageText: '', error: String(err.message || err).slice(0, 220) });
      toast('精修失败，已保留原稿：' + String(err.message || err).slice(0, 160));
    }
  }, [updateNodeData, toast, streamLlmText]);

  /* ── 链接提取 ── */
  const runExtract = useCallback(async (id, url) => {
    if (!url || !url.trim()) return toast('请先输入链接');
    updateNodeData(id, { state: 'extracting', content: '' });
    try {
      const html = await api.fetchUrl(url.trim());
      const text = extractReadable(html);
      if (!text || text.length < 30) throw new Error('未提取到有效正文');
      updateNodeData(id, { state: 'done', content: text });
      toast(`提取完成，共 ${text.length} 字`);
    } catch (err) {
      updateNodeData(id, { state: 'error' });
      toast('提取失败：' + String(err.message || err).slice(0, 200));
    }
  }, [updateNodeData, toast]);

  const analyzeReferenceImage = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    const imagePath = node?.data?.assetPath || node?.data?.referencePath;
    if (!imagePath) return toast('请先选择或上传图片素材');
    updateNodeData(id, { referenceAnalysisState: 'running', referenceAnalysisError: '' });
    try {
      const { id: llmId } = llmProfileFor(storeRef.current?.settings, node?.data?.llmId);
      const analysis = await api.analyzeReferenceImage(imagePath, { llmId });
      updateNodeData(id, { referenceAnalysis: analysis, referencePrompt: analysis.prompt, referenceAnalysisState: 'done', referenceAnalysisError: '' });
      toast('图片结构分析完成，提示词已生成并可编辑');
    } catch (err) {
      updateNodeData(id, { referenceAnalysisState: 'error', referenceAnalysisError: String(err.message || err).slice(0, 220) });
      toast('图片结构分析失败：' + String(err.message || err).slice(0, 160));
    }
  }, [updateNodeData, toast]);

  const runImage = useCallback(async id => {
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    const inputs = collectInputs(id);
    const connectedImages = collectConnectedNodes(nodesRef.current, edgesRef.current, id).flatMap(source => {
      if (source.type === 'img') {
        const sources = Array.isArray(source.data?.imageSources) && source.data.imageSources.length
          ? source.data.imageSources
          : [{ path: source.data?.assetPath || source.data?.referencePath, assetId: source.data?.assetId }];
        return sources.filter(item => item?.path).map(item => ({ path: item.path, assetId: item.assetId, role: item.role || source.data?.assetRole || (item.assetId ? 'material' : 'reference'), name: item.name || source.data?.label || '上游图片节点素材' }));
      }
      if (source.type === 'image-result') return (source.data?.images || []).filter(image => image?.path).map(image => ({ path: image.path, role: 'material', name: '上游生成图片' }));
      return [];
    });
    const ownImages = Array.isArray(node.data.imageSources) && node.data.imageSources.length
      ? node.data.imageSources
      : [{ path: node.data.assetPath || node.data.referencePath, assetId: node.data.assetId, name: '' }];
    const attachedImages = [...ownImages, ...connectedImages]
      .filter(item => item?.path)
      .filter((item, index, list) => list.findIndex(other => other.path === item.path) === index);
    const attachedImage = attachedImages[0]?.path || '';
    const attachedImageAsset = attachedImages[0]?.assetId
      ? brandRef.current?.assets?.find(asset => asset.id === attachedImages[0].assetId)
      : null;
    const attachedImageRole = node.data.assetRole || connectedImages[0]?.role || 'reference';
    const attachedImageName = attachedImageAsset?.name || attachedImages[0]?.name || '图片节点素材';
    const preset = selectedImagePreset({
      presets: storeRef.current.settings.presets || [], rules: storeRef.current.settings.rules || [],
      presetId: node.data.presetId, ruleId: node.data.ruleId,
    });
    const directPrompt = String(node.data.prompt || '').trim();
    const requestedCount = expectedImageCount(node.data.count);
    const scenes = planImageScenes(inputs, requestedCount);
    if (!directPrompt && !inputs.length && !attachedImage) return toast('请填写图片生成指令、选择图片素材，或连接上游文本/图片节点');
    const brandOutputDir = await ensureBrandOutputDir();
    if (!brandOutputDir) return;
    updateNodeData(id, { state: 'running', error: '', imageProgress: { done: 0, total: requestedCount } });
    try {
      const referenceImages = await Promise.all(attachedImages.map(item => api.readImageDataUrl(item.path)));
      const referenceImage = referenceImages[0] || '';
      const generated = [];
      for (const scene of scenes) {
        const imageRole = attachedImageRole === 'material' ? '生成素材' : '视觉参考';
        const imageInput = attachedImage ? {
          source: attachedImages.length > 1 ? `${attachedImageName}等 ${attachedImages.length} 张图片` : attachedImageName,
          role: imageRole === '生成素材' ? '生成素材：使用图片中的对象或元素作为生成主体，不要仅把它当作风格参考' : '视觉参考：借鉴构图、风格和色彩，可不照搬图片主体',
          content: imageRole === '生成素材' ? '已附带图片文件作为生成主体或元素素材。' : '已附带图片文件作为视觉构图与风格参考。',
        } : null;
        const analyzedImageInput = node.data.referencePrompt ? {
          source: '图片结构分析',
          role: imageRole === '生成素材' ? '图片素材的可编辑生成提示' : '视觉参考的可编辑提示',
          content: node.data.referencePrompt,
        } : null;
        const prompt = buildImagePrompt({ directPrompt, templatePrompt: preset?.prompt, inputs: [...inputs, imageInput, analyzedImageInput].filter(Boolean), scene });
        const batch = await api.generateImage({
          prompt, ratio: node.data.ratio || '1:1', count: 1, referenceImage, referenceImages,
          brandDir: brandOutputDir, name: `GEO 配图-${scene.index}`,
        });
        if (!batch.length) throw new Error(`第 ${scene.index} 个场景没有返回图片`);
        generated.push({ ...batch[0], sceneIndex: scene.index, sceneTotal: scene.total, sceneSource: scene.source, scenePrompt: prompt });
        updateNodeData(id, { state: 'running', imageProgress: { done: generated.length, total: requestedCount } });
      }
      const results = mergeImageResults(generated, requestedCount);
      updateNodeData(id, { state: 'done', images: results, imageProgress: null, error: '' });
      addResult(node, 'image-result', { images: results });
      toast(`图片生成完成：${results.length} 张，已按文章顺序衔接（${summarizeNodeInputs(inputs)}）`);
    } catch (err) {
      updateNodeData(id, { state: 'error', imageProgress: null, error: String(err.message || err).slice(0, 220) });
      toast('图片生成失败：' + String(err.message || err).slice(0, 160));
    }
  }, [collectInputs, ensureBrandOutputDir, updateNodeData, toast, addResult]);

  /* ── 检测巡检（多平台） ── */
  const runDetect = useCallback(async id => {
    const brandName = brandRef.current?.name || '';
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    const PLATFORM_LABELS = { doubao: '豆包', yuanbao: '腾讯元宝', deepseek: 'DeepSeek', qwen: '通义千问', ernie: '文心一言' };
    const platform = (node.data.platforms?.[0]) || 'doubao';
    const platformLabel = PLATFORM_LABELS[platform] || '豆包';
    const parseList = s => String(s || '').split(/[\n,，、;；]+/).map(x => x.trim()).filter(Boolean);
    let questions = parseList(node.data.questions);
    /* 上游文本节点内容按行并入问题清单 */
    const inputs = collectInputs(id);
    if (inputs.length) {
      questions = [...questions, ...inputs.flatMap(t => String(t.content || '').split(/\r?\n/).map(q => q.trim()).filter(Boolean))];
    }
    questions = [...new Set(questions)];
    if (!questions.length) return toast('请输入问题，或连接上游文本节点（一行一个问题）');
    const brandKeywords = parseList(node.data.brandKeywords).length ? parseList(node.data.brandKeywords) : [brandRef.current?.name || ''].filter(Boolean);
    const competitors = parseList(node.data.competitors);
    const brandOutputDir = await ensureBrandOutputDir();
    if (!brandOutputDir) return;
    updateNodeData(id, { state: 'running', progress: { index: 0, total: questions.length, stage: 'starting', question: '' }, report: '', results: [], screenshots: [], error: '' });
    try {
      const r = await api.detectRun({
        questions, brandDir: brandOutputDir, platform,
      }, {
        onProgress: p => updateNodeData(id, { progress: { index: p.index, total: p.total, stage: p.stage, question: p.question || '' }, state: 'running' }),
      });
      const results = r.results || [];
      const { id: judgeLlmId, profile: judgeLlm } = llmProfileFor(storeRef.current?.settings, node.data?.llmId);
      const judgeEnabled = llmHasKey(judgeLlm);
      if (judgeEnabled) {
        for (const result of results) {
          if (result.error || !result.answer?.text?.trim()) continue;
          try {
            const raw = await api.llmChat([{ role: 'user', content: buildJudgePrompt({
              platform: platformLabel, brandName, brandKeywords, competitors,
              question: result.question, answer: result.answer.text, citations: result.citations?.items || [],
            }) }], { llmId: judgeLlmId });
            let parsed;
            try { parsed = JSON.parse(String(raw).replace(/^```json\s*|\s*```$/g, '').trim()); }
            catch { throw new Error('Judge 返回不是有效 JSON'); }
            result.judge = normalizeJudgeResult(parsed);
          } catch (judgeError) {
            result.judge = { error: String(judgeError?.message || judgeError).slice(0, 240) };
          }
        }
      }
      const screenshots = results.filter(x => x.evidence?.answerScreenshotPath || x.screenshotPath).map(x => {
        const p = x.evidence?.answerScreenshotPath || x.screenshotPath;
        return { path: p, url: localFileUrl(p) };
      });
      const report = buildDetectReport({
        platform: platformLabel, brandName, brandKeywords, competitors,
        answers: results, ts: new Date().toISOString(),
      });
      const errs = results.filter(x => x.error).length;
      const nextState = results.length > 0 && errs === results.length ? 'error' : 'done';
      updateNodeData(id, { state: nextState, results, screenshots, report, progress: null, error: errs === results.length ? '所有问题均未采集到有效回答，请查看报告中的采集异常' : '' });
      addResult(node, 'detect-result', { content: report, screenshots }, 420);
      toast(errs === results.length ? '巡检失败：所有问题均未采集到有效回答' : errs ? `巡检完成：${results.length - errs} 成功 / ${errs} 失败` : `巡检完成：${results.length} 个回答已采集与分析`);
    } catch (err) {
      updateNodeData(id, { state: 'error', error: String(err.message || err).slice(0, 220) });
      toast('巡检失败：' + String(err.message || err).slice(0, 160));
    }
  }, [collectInputs, ensureBrandOutputDir, updateNodeData, toast, addResult]);

  const cancelDetect = useCallback(() => { api.detectCancel().catch(() => {}); toast('已请求取消巡检'); }, [toast]);

  /* ── Agent：先规划，用户确认后才改动和执行工作流 ── */
  const askAgent = useCallback(async goal => {
    const text = String(goal || '').trim();
    if (!text || agentBusy) return;
    if (!storeRef.current?.settings?.llm?.apiKey && !storeRef.current?.settings?.llm?.apiKeyEnc) {
      toast('未配置模型 API Key，请先在「设置」中填写');
      setModal({ type: 'settings' });
      return;
    }
    setAgentBusy(true);
    setAgentPlan(null);
    setAgentMessages(current => [...current, { role: 'user', content: text }, { role: 'agent', content: '正在理解目标并规划工作流…' }]);
    try {
      const prompt = buildAgentPlannerPrompt({
        goal: text,
        brand: brandRef.current,
        references: referenceNodes,
        profiles: storeRef.current.settings.contentProfiles || SYSTEM_CONTENT_PROFILES,
      });
      const raw = await api.llmChat([{ role: 'user', content: prompt }], { temperature: 0.2, maxTokens: 1800 });
      if (!isCurrentCanvas()) return;
      const nextPlan = parseAgentPlan(raw);
      validateAgentPlan(nextPlan, { existingNodes: nodesRef.current });
      setAgentPlan(nextPlan);
      setAgentMessages(current => [...current.slice(0, -1), { role: 'agent', content: nextPlan.summary }]);
    } catch (err) {
      const message = String(err?.message || err).slice(0, 240);
      setAgentMessages(current => [...current.slice(0, -1), { role: 'agent', content: `规划失败：${message}` }]);
      toast('Agent 规划失败：' + message);
    } finally {
      setAgentBusy(false);
    }
  }, [agentBusy, referenceNodes, toast, isCurrentCanvas]);

  const approveAgentPlan = useCallback(async () => {
    const plan = agentPlan;
    if (!plan || agentBusy) return;
    const keyMap = new Map();
    const created = [];
    const flowCenter = { x: 240, y: 140 };
    setAgentBusy(true);
    try {
      for (const action of plan.actions) {
        if (action.type !== 'create_node') continue;
        const id = uid('n');
        keyMap.set(action.key, id);
        const index = created.length;
        const data = action.nodeType === 'img' ? imageNodeData(action.data) : {
          ...action.data,
          state: 'idle',
          ...(action.nodeType === 'gen' ? { result: '' } : {}),
        };
        created.push({ id, type: action.nodeType, position: { x: flowCenter.x + (index % 3) * 360, y: flowCenter.y + Math.floor(index / 3) * 260 }, data });
      }
      const resolve = value => {
        if (keyMap.has(value)) return keyMap.get(value);
        return nodesRef.current.some(node => node.id === value) ? value : null;
      };
      const newEdges = [];
      for (const action of plan.actions) {
        if (action.type !== 'connect') continue;
        const source = resolve(action.from); const target = resolve(action.to);
        if (source && target && source !== target) newEdges.push({ id: uid('e'), source, target });
      }
      const nextNodes = [...nodesRef.current, ...created];
      const nextEdges = [...edgesRef.current, ...newEdges];
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      scheduleCommit();
      const runTargets = plan.actions.filter(action => action.type === 'run').map(action => resolve(action.target)).filter(Boolean);
      for (const id of runTargets) {
        if (!isCurrentCanvas()) return;
        const target = [...created, ...nodesRef.current].find(node => node.id === id);
        if (!target) continue;
        if (target.type === 'gen') await runNode(id);
        else if (target.type === 'img') await runImage(id);
        else if (target.type === 'link') await runExtract(id, target.data?.url);
      }
      if (!isCurrentCanvas()) return;
      for (const action of plan.actions.filter(item => item.type === 'save')) {
        if (!isCurrentCanvas()) return;
        const id = resolve(action.target);
        if (id) await saveArtifactRef.current?.(id);
      }
      setAgentMessages(current => [...current, { role: 'agent', content: '计划已执行完成，相关节点和产物已回到画布中。' }]);
      setAgentPlan(null);
      toast('Agent 工作流已执行');
    } catch (err) {
      const message = String(err?.message || err).slice(0, 240);
      setAgentMessages(current => [...current, { role: 'agent', content: `执行中断：${message}` }]);
      toast('Agent 执行失败：' + message);
    } finally {
      setAgentBusy(false);
    }
  }, [agentPlan, agentBusy, isCurrentCanvas, runNode, runImage, runExtract, scheduleCommit, toast, setNodes, setEdges]);

  const resetAgentPlan = useCallback(() => setAgentPlan(null), []);

  const detectLogin = useCallback(async platformName => {
    if (!api.detectLogin) throw new Error('请在 SpiderGEO 桌面程序中打开登录窗口');
    const name = String(platformName || '').trim();
    if (!name) throw new Error('未指定登录平台，请从对应平台入口发起登录');
    return api.detectLogin({ platform: name });
  }, [api]);

  /* ── 保存 / 导出（读 ref，保持引用稳定） ── */
  const getNodeContent = useCallback(id => {
    const n = nodesRef.current.find(n => n.id === id);
    if (!n) return null;
    return (n.data.result || n.data.content || n.data.report || '').trim() || null;
  }, []);

  const saveArtifact = useCallback(async id => {
    const brandOutputDir = await ensureBrandOutputDir();
    if (!brandOutputDir) return;
    const content = getNodeContent(id);
    if (!content) return toast('该节点暂无可保存的内容');
    try {
      const p = await api.saveArtifact({ brandDir: brandOutputDir, name: deriveTitle(content), text: content });
      toast('已保存 Markdown：' + p);
      api.openFolder(p);
    } catch (err) {
      toast('保存失败：' + String(err.message || err).slice(0, 200));
    }
  }, [getNodeContent, ensureBrandOutputDir, toast]);
  saveArtifactRef.current = saveArtifact;

  const exportNode = useCallback(async (id, { format, ratio, name }) => {
    const brandOutputDir = await ensureBrandOutputDir();
    if (!brandOutputDir) return;
    const content = getNodeContent(id);
    if (!content) return toast('该节点暂无可导出的产物');
    const title = name?.trim() || deriveTitle(content);
    const dir = brandOutputDir;
    try {
      if (format === 'md') {
        const p = await api.saveArtifact({ brandDir: dir, name: title, text: content });
        toast('已保存 Markdown：' + p);
        api.openFolder(p);
      } else if (format === 'pdf') {
        const attached = edgesRef.current.filter(e => e.source === id).flatMap(e => {
          const node = nodesRef.current.find(n => n.id === e.target);
          return node?.type === 'img' ? (node.data.images || []) : [];
        });
        const imageData = await Promise.all(attached.map(image => api.readImageDataUrl(image.path)));
        const html = renderArticleHtmlWithImages({ title, brandName: brandRef.current?.name, accent: brandRef.current?.color, contentMd: content, images: imageData });
        const p = await api.exportPdf({ html, brandDir: dir, name: title });
        toast('已导出 PDF：' + p);
        api.openFolder(p);
      } else {
        const { width, height } = ratioSize(RATIOS.includes(ratio) ? ratio : '1:1');
        const pages = splitPages({ contentMd: content, ratio: ratio || '1:1' });
        const htmls = pages.map((seg, i) => renderImagePageHtml({
          width, height, brandName: brandRef.current?.name, title, segment: seg,
          accent: brandRef.current?.color, pageNo: i + 1, totalPages: pages.length,
        }));
        const attached = edgesRef.current.filter(e => e.source === id).flatMap(e => {
          const node = nodesRef.current.find(n => n.id === e.target);
          return node?.type === 'img' ? (node.data.images || []) : [];
        });
        for (const image of attached) {
          const dataUrl = await api.readImageDataUrl(image.path);
          htmls.push(`<html><body style="margin:0"><img src="${dataUrl}" style="width:${width}px;height:${height}px;object-fit:contain"></body></html>`);
        }
        const paths = await api.exportImage({ pages: htmls, width, height, brandDir: dir, name: title });
        toast(`已导出图片 ${paths.length} 张（${ratio}）`);
        api.openFolder(paths[0]);
      }
    } catch (err) {
      toast('导出失败：' + String(err.message || err).slice(0, 200));
    }
  }, [getNodeContent, ensureBrandOutputDir, toast]);

  /* ── 品牌操作 ── */
  const switchWorkflow = useCallback(id => {
    if (!store || id === activeWorkflowId) return;
    const item = workflowItems.find(w => w.id === id);
    if (!item) return;
    mutateStore(s => { s.activeWorkflow[s.activeBrand] = id; s.workflows[s.activeBrand] = { nodes: item.nodes, edges: item.edges }; });
    resetHistory();
    toast(`已切换工作流：${item.name}`);
  }, [store, activeWorkflowId, workflowItems, mutateStore, resetHistory, toast]);

  const createWorkflow = useCallback(() => {
    const id = uid('wf'); const item = { id, name: `新工作流 ${workflowItems.length + 1}`, createdAt: new Date().toISOString(), ...seedWorkflow() };
    mutateStore(s => { s.workflowLists[s.activeBrand] = [...(s.workflowLists[s.activeBrand] || []), item]; s.activeWorkflow[s.activeBrand] = id; s.workflows[s.activeBrand] = { nodes: item.nodes, edges: item.edges }; });
    resetHistory(); toast('已创建新工作流');
  }, [workflowItems.length, mutateStore, resetHistory, toast]);

  const renameWorkflow = useCallback((workflowId = activeWorkflowId) => {
    const target = workflowItems.find(item => item.id === workflowId);
    const name = window.prompt('画布名称', target?.name || '画布');
    if (!name?.trim()) return;
    mutateStore(s => { s.workflowLists[s.activeBrand] = (s.workflowLists[s.activeBrand] || []).map(w => w.id === workflowId ? { ...w, name: name.trim() } : w); });
  }, [activeWorkflowId, workflowItems, mutateStore]);

  const deleteWorkflow = useCallback(id => {
    if (!store || (store.workflowLists?.[store.activeBrand] || []).length <= 1) return toast('至少保留一个画布，无法删除');
    const target = (store.workflowLists?.[store.activeBrand] || []).find(item => item.id === id);
    if (!target || !window.confirm(`确定删除画布“${target.name}”吗？此操作不可撤销。`)) return;
    const list = (store.workflowLists?.[store.activeBrand] || []).filter(item => item.id !== id);
    const nextId = id === activeWorkflowId ? list[0].id : activeWorkflowId;
    const nextWorkflow = list.find(item => item.id === nextId) || list[0];
    const next = {
      ...store,
      workflowLists: { ...store.workflowLists, [store.activeBrand]: list },
      activeWorkflow: { ...store.activeWorkflow, [store.activeBrand]: nextId },
      workflows: { ...store.workflows, [store.activeBrand]: nextWorkflow },
    };
    setStore(next);
    if (id === activeWorkflowId) {
      resetHistory();
    }
    toast('画布已删除');
  }, [store, activeWorkflowId, resetHistory, toast]);

  const switchBrand = useCallback(id => {
    if (!store || id === store.activeBrand) return;
    mutateStore(s => { s.activeBrand = id; });
    setMonitorOpen(false);
    resetHistory();   // 历史不跨品牌
    toast(`已切换品牌：${store.brands.find(b => b.id === id)?.name}`);
  }, [store, mutateStore, resetHistory, toast]);

  const renameBrand = useCallback((id = store?.activeBrand) => {
    const target = store?.brands.find(item => item.id === id);
    const name = window.prompt('品牌名称', target?.name || '品牌');
    if (!name?.trim()) return;
    mutateStore(s => { s.brands = s.brands.map(item => item.id === id ? { ...item, name: name.trim() } : item); });
  }, [store, mutateStore]);

  const deleteBrand = useCallback(id => {
    if (!store || store.brands.length <= 1) return toast('至少保留一个品牌，无法删除');
    const target = store.brands.find(b => b.id === id);
    if (!target || !window.confirm(`确定删除品牌“${target.name}”及其工作流、知识库吗？此操作不可撤销。`)) return;
    const next = store.brands.filter(b => b.id !== id);
    const nextActive = id === store.activeBrand ? next[0].id : store.activeBrand;
    setMonitorSessions(items => items.filter(item => item.id !== id));
    const nextStore = initializeWorkflows({ ...store, brands: next, activeBrand: nextActive });
    setStore(nextStore);
    if (id === store.activeBrand) {
      resetHistory();
    }
    toast('品牌已删除');
  }, [store, resetHistory, toast]);

  const createBrand = useCallback(name => {
    const b = newBrand(name || '新品牌', store.brands.length);
    const wf = seedWorkflow();
    mutateStore(s => {
      s.brands.push(b);
      s.workflows[b.id] = wf;
      s.workflowLists[b.id] = [{ id: 'wf-default', name: '默认工作流', createdAt: b.createdAt, ...wf }];
      s.activeWorkflow[b.id] = 'wf-default';
      s.activeBrand = b.id;
    });
    resetHistory();
    toast('已创建品牌：' + b.name);
  }, [store, mutateStore, resetHistory, toast]);

  /* ── 右键菜单 ── */
  const onPaneContextMenu = useCallback(e => {
    if (e.target.closest('textarea, input, select, button, [contenteditable="true"]')) return;
    e.preventDefault();
    setSubOpen(false);
    /* 智能定位：菜单整体夹在视口内，避免底部/右侧溢出出现滚动条 */
    const MENU_W = 190, MENU_H = 380;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - MENU_W - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - MENU_H - 8));
    setMenu({
      x, y,
      flow: screenToFlowPosition({ x: e.clientX, y: e.clientY }),
    });
  }, [screenToFlowPosition]);

  const copyContent = useCallback(async text => { await navigator.clipboard?.writeText(text); toast('已复制内容'); }, [toast]);
  const importTextFile = useCallback(async (id, event) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    try { const text = await readUploadText(file, api.parseDocx); updateNodeData(id, { content: text }); toast('已导入文件内容'); }
    catch (err) { toast('导入失败：' + String(err.message || err).slice(0, 160)); }
  }, [updateNodeData, toast]);
  const onConnect = useCallback(params => {
    if (!params.source || !params.target || params.source === params.target) return;
    setEdges(eds => addEdge(params, eds));
    scheduleCommit();
  }, [setEdges, scheduleCommit]);
  const onConnectEnd = useCallback((event, connectionState) => {
    if (connectionState.isValid || !connectionState.fromNode) return;
    const point = 'clientX' in event ? { x: event.clientX, y: event.clientY } : { x: event.changedTouches?.[0]?.clientX || 0, y: event.changedTouches?.[0]?.clientY || 0 };
    setConnectMenu({ x: point.x, y: point.y, source: connectionState.fromNode.id });
  }, []);
  const createFromConnect = useCallback(type => {
    if (!connectMenu) return;
    const source = nodesRef.current.find(n => n.id === connectMenu.source);
    if (!source) return setConnectMenu(null);
    const id = uid('n');
    const data = type === 'gen'
      ? { topic: '', words: 800, count: 1, format: 'Markdown', state: 'idle', result: '', profileId: DEFAULT_CONTENT_PROFILE_ID }
      : type === 'structure'
        ? { state: 'idle', result: '', error: '' }
        : type === 'image-structure'
          ? { state: 'idle', result: '', prompt: '', error: '' }
          : imageNodeData();
    setNodes(ns => [...ns, { id, type, position: { x: source.position.x + 360, y: source.position.y + 80 }, data }]);
    setEdges(es => addEdge({ id: uid('e'), source: source.id, target: id }, es));
    scheduleCommit(); setConnectMenu(null); toast('已创建并连接节点');
  }, [connectMenu, setNodes, setEdges, scheduleCommit, toast]);

  /* 右键连线：直接切断（有撤销兜底） */
  const onEdgeContextMenu = useCallback((e, edge) => {
    e.preventDefault();
    setEdges(eds => eds.filter(x => x.id !== edge.id));
    scheduleCommit();
    toast('已切断连线');
  }, [setEdges, scheduleCommit, toast]);

  /* Delete 键删除节点/连线（React Flow remove 变更）→ 入历史 */
  const handleNodesChange = useCallback(changes => {
    onNodesChange(changes);
    if (changes.some(c => c.type === 'remove')) scheduleCommit();
  }, [onNodesChange, scheduleCommit]);
  const handleEdgesChange = useCallback(changes => {
    onEdgesChange(changes);
    if (changes.some(c => c.type === 'remove')) scheduleCommit();
  }, [onEdgesChange, scheduleCommit]);

  /* ── 复制 / 粘贴 ── */
  const clipboardRef = useRef(null);
  const copySelection = useCallback(() => {
    const selected = nodesRef.current.filter(n => n.selected);
    if (!selected.length) return toast('请先选中要复制的节点（点选或框选）');
    const ids = new Set(selected.map(n => n.id));
    clipboardRef.current = {
      nodes: JSON.parse(JSON.stringify(selected.map(n => ({ ...n, selected: false })))),
      edges: JSON.parse(JSON.stringify(edgesRef.current.filter(e => ids.has(e.source) && ids.has(e.target)))),
    };
    toast(`已复制 ${selected.length} 个节点`);
  }, [toast]);

  const pasteClipboard = useCallback(flowPos => {
    const clip = clipboardRef.current;
    if (!clip?.nodes?.length) return toast('剪贴板为空：选中节点后 Ctrl+C 复制');
    const pos = flowPos || screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const base = clip.nodes[0].position;
    const idMap = {};
    const newNodes = clip.nodes.map(n => {
      const id = uid('n'); idMap[n.id] = id;
      return { ...n, id, selected: false, position: { x: pos.x + n.position.x - base.x + 40, y: pos.y + n.position.y - base.y + 40 } };
    });
    const newEdges = clip.edges.map(e => ({ ...e, id: uid('e'), source: idMap[e.source] || e.source, target: idMap[e.target] || e.target }));
    setNodes(nds => [...nds, ...newNodes]);
    setEdges(eds => [...eds, ...newEdges]);
    scheduleCommit();
    toast(`已粘贴 ${newNodes.length} 个节点`);
  }, [screenToFlowPosition, setNodes, setEdges, scheduleCommit, toast]);

  /* ── 上传文本 / Word 文件 → 生成文本节点 ── */
  const uploadRef = useRef(null);
  const imageUploadRef = useRef(null);
  const addImageFile = useCallback(async (file, pos) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file?.type)) return toast('请选择 PNG、JPEG 或 WebP 图片');
    if (file.size > 10 * 1024 * 1024) return toast('图片不能超过 10MB');
    const imageBrand = brandRef.current;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const filePath = await api.saveReferenceImage({ brandDir: safeBrandDir(imageBrand?.name), name: file.name || '粘贴图片', dataUrl: String(reader.result || '') });
        const asset = addAsset({ kind: 'image', name: file.name || '粘贴图片', path: filePath, source: '画布粘贴' });
        setNodes(ns => [...ns, { id: uid('n'), type: 'img', position: pos || { x: 120, y: 120 }, data: imageNodeData({ assetId: asset.id, assetPath: filePath, referencePath: filePath }) }]);
        scheduleCommit(); toast('图片已添加为图片节点');
      } catch (err) { toast('图片保存失败：' + String(err.message || err).slice(0, 160)); }
    };
    reader.readAsDataURL(file);
  }, [setNodes, scheduleCommit, toast, addAsset]);

  const onUploadFile = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (uploadRef.current) uploadRef.current.value = '';
    try {
      const text = await readUploadText(f, api.parseDocx);
      if (!text || !text.trim()) return toast('文件为空或未识别到文本');
      const pos = menuRef.current?.flow || { x: 120, y: 120 };
      setNodes(nds => [...nds, { id: uid('n'), type: 'text', position: pos, data: { content: `【来源文件：${f.name}】\n\n${text.trim()}` } }]);
      scheduleCommit();
      toast('已导入文件：' + f.name);
    } catch (err) {
      toast('导入失败：' + String(err.message || err).slice(0, 200));
    }
  };
  const menuRef = useRef(null); menuRef.current = menu;
  useEffect(() => {
    const onPaste = e => {
      if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      const item = [...(e.clipboardData?.items || [])].find(x => x.type.startsWith('image/'));
      if (item) { e.preventDefault(); addImageFile(item.getAsFile(), menuRef.current?.flow || { x: 120, y: 120 }); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addImageFile]);

  /* ── 全局快捷键：撤销/重做/复制/粘贴（输入框聚焦时不拦截） ── */
  useEffect(() => {
    const onKey = e => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'c') { copySelection(); }
      else if (k === 'v') { pasteClipboard(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, copySelection, pasteClipboard]);

  const ctxValue = useMemo(() => ({
    brand, toast, runNode, refineNode, runStructure, runImageStructure, runExtract, runImage, analyzeReferenceImage, runDetect, cancelDetect, updateNodeData, deleteNode,
    getNodeData: id => nodesRef.current.find(n => n.id === id)?.data || {},
    referenceNodes, mentionQuery, setMentionQuery,
    openNodeMenu: (event, id) => { event.preventDefault(); setNodeMenu({ x: event.clientX, y: event.clientY, id }); },
    openImageMenu: (event, path) => { setImageMenu({ x: event.clientX, y: event.clientY, path }); },
    copyContent, importTextFile,
    copyImage: async path => { try { await api.copyImageToClipboard(path); toast('图片已复制，可粘贴到其他应用'); } catch (err) { toast('复制图片失败：' + String(err.message || err).slice(0, 120)); } },
    saveImageAs: async path => { try { const saved = await api.saveImageAs(path); if (saved) toast('图片已保存：' + saved); } catch (err) { toast('保存图片失败：' + String(err.message || err).slice(0, 120)); } },
    openFolder: path => api.openFolder(path),
    chooseBrandOutputDir: async () => {
      const selected = await api.chooseBrandOutputDir(brandRef.current?.outputDir || '');
      if (selected) { mutateStore(s => { const b = s.brands.find(item => item.id === s.activeBrand); if (b) b.outputDir = selected; }); toast('品牌保存文件夹已更新'); }
      return selected;
    },
    assets: [...(brand?.assets || [])],
    addAsset,
    mutateStore,
    presets: [...(store?.settings?.presets || [])],
    rules: [...(store?.settings?.rules || [])],
    contentProfiles: [...(store?.settings?.contentProfiles || SYSTEM_CONTENT_PROFILES)],
    llmProfiles: [...(store?.settings?.llms || [])],
    activeLlmId: store?.settings?.activeLlmId || '',
    openProfile: profileId => setModal({ type: 'profile', profileId }),
    openImagePreset: presetId => setPresetModal({ presetId }),
    openRule: (ruleId, scope) => setModal({ type: 'rule', ruleId, scope }),
    disconnectNode: id => { setEdges(eds => eds.filter(e => e.source !== id && e.target !== id)); toast('已断开该节点的全部连线'); },
    openKb: () => setModal({ type: 'kb' }),
    openArticleEditor: nodeId => setModal({ type: 'article', nodeId }),
    openExport: nodeId => setModal({ type: 'export', nodeId }),
    saveArtifact, exportNode,
  }), [brand, toast, runNode, refineNode, runStructure, runImageStructure, runExtract, runImage, analyzeReferenceImage, runDetect, cancelDetect, updateNodeData, deleteNode, saveArtifact, exportNode, referenceNodes, addAsset, store?.settings?.presets, store?.settings?.rules, store?.settings?.contentProfiles, store?.settings?.llms, store?.settings?.activeLlmId, mutateStore]);

  if (loadError) return <div className="boot">本地数据读取失败，已暂停自动保存。{loadError}</div>;
  if (!store) return <div className="boot">蜘蛛GEO 启动中…</div>;

  const openMonitor = () => {
    if (!brand) return;
    /* 每个品牌只保留一个常驻会话；关闭仅隐藏，不中断采集或清空草稿。 */
    setMonitorSessions(current => current.some(item => item.id === brand.id) ? current : [...current, brand]);
    setMonitorOpen(true);
  };

  const connectOptions = sourceType => {
    const imageSource = sourceType === 'img' || sourceType === 'image-result';
    return imageSource
      ? [{ type: 'img', label: '生成图片' }, { type: 'image-structure', label: '分析图片结构' }]
      : [{ type: 'gen', label: '生成内容' }, { type: 'structure', label: '分析内容结构' }];
  };

  return (
    <NodeCtx.Provider value={ctxValue}>
      <div className="app">
        <div className="main">
          <Sidebar
            store={store}
            workflowItems={workflowItems}
            activeWorkflowId={activeWorkflowId}
            onSwitchWorkflow={switchWorkflow}
            onCreateWorkflow={createWorkflow}
            onRenameWorkflow={renameWorkflow}
            onDeleteWorkflow={deleteWorkflow}
            theme={store.settings.ui?.theme || 'light'}
            collapsed={!sidebarOpen}
            onThemeChange={theme => mutateStore(s => { s.settings.ui = { ...(s.settings.ui || {}), theme }; })}
            onPreset={() => setPresetModal(true)}
            onCollapse={nextCollapsed => setSidebarOpen(!nextCollapsed)}
            onSwitch={switchBrand}
            onRenameBrand={renameBrand}
            onDeleteBrand={deleteBrand}
            onNew={() => setModal({ type: 'newBrand' })}
            onKb={() => setModal({ type: 'kb' })}
            onAssets={tab => setModal({ type: 'assets', tab })}
            onSettings={() => setModal({ type: 'settings' })}
            onMonitor={openMonitor}
          />
          <div className="canvas-wrap">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={onConnect}
              onConnectEnd={onConnectEnd}
              nodeTypes={nodeTypes}
              onPaneContextMenu={onPaneContextMenu}
              onEdgeContextMenu={onEdgeContextMenu}
              onNodeDragStop={onNodeDragStop}
              fitView
              proOptions={{ hideAttribution: true }}
            >
              <Background variant="dots" gap={24} size={1.2} color="var(--border)" />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable style={{ width: 180, height: 120 }} />
            </ReactFlow>
            <button type="button" className="agent-launcher" onClick={() => setAgentOpen(true)} aria-label="打开工作流 Agent">
              <span className="agent-launcher-mark" aria-hidden="true">✦</span>
              <span className="agent-launcher-placeholder">描述你想完成的工作…</span>
              <span className="agent-launcher-shortcut">/ 技能</span>
              <span className="agent-launcher-mic" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></span>
              <span className="agent-launcher-plus" aria-hidden="true">＋</span>
            </button>
          </div>
        </div>
      </div>

        {/* 连接菜单按来源节点类型动态展示一级节点对应的二级能力。 */}
        {connectMenu && <div className="ctx-menu show" style={{ left: connectMenu.x, top: connectMenu.y }} onMouseLeave={() => setConnectMenu(null)}>
        <div className="cm-title">连接后创建{connectMenu.source && (() => { const source = nodesRef.current.find(node => node.id === connectMenu.source); return source ? ` · ${source.data?.label || NODE_LABEL[source.type] || source.type}` : ''; })()}</div>
        {connectOptions(nodesRef.current.find(node => node.id === connectMenu.source)?.type).map(option => <button key={option.type} className="cm-item" onClick={() => createFromConnect(option.type)}>{option.label}</button>)}
      </div>}

      {imageMenu && <div className="ctx-menu show" style={{ left: imageMenu.x, top: imageMenu.y }} onMouseLeave={() => setImageMenu(null)}>
        <div className="cm-title">图片操作</div>
        <button className="cm-item" onClick={() => { ctxValue.copyImage(imageMenu.path); setImageMenu(null); }}>复制图片</button>
        <button className="cm-item" onClick={() => { ctxValue.saveImageAs(imageMenu.path); setImageMenu(null); }}>保存为…</button>
        <button className="cm-item" onClick={() => { api.openFolder(imageMenu.path); setImageMenu(null); }}>打开所在目录</button>
      </div>}

      {nodeMenu && <div className="ctx-menu show" style={{ left: nodeMenu.x, top: nodeMenu.y }} onMouseLeave={() => setNodeMenu(null)}>
        <button className="cm-item" onClick={() => { const n = nodesRef.current.find(n => n.id === nodeMenu.id); if (n) { clipboardRef.current = { nodes: [{ ...n, selected: false }], edges: [] }; toast('已复制节点'); } setNodeMenu(null); }}>复制节点</button>
        <button className="cm-item" onClick={() => { pasteClipboard({ x: 300, y: 180 }); setNodeMenu(null); }}>粘贴节点</button>
        <button className="cm-item" onClick={() => { deleteNode(nodeMenu.id); setNodeMenu(null); }}>删除节点</button>
        <button className="cm-item" onClick={() => { setEdges(eds => eds.filter(e => e.source !== nodeMenu.id && e.target !== nodeMenu.id)); setNodeMenu(null); toast('已断开连接'); }}>断开连接</button>
      </div>}

      {menu && (
        <div className="ctx-menu show" style={{ left: menu.x, top: menu.y }} onMouseLeave={() => setMenu(null)}>
          <button className="cm-item" onClick={() => { undo(); setMenu(null); }}>撤销<span>Ctrl+Z</span></button>
          <button className="cm-item" onClick={() => { redo(); setMenu(null); }}>重做<span>Ctrl+Shift+Z</span></button>
          <div className="cm-sep" />
          <button className="cm-item" onClick={() => { copySelection(); setMenu(null); }}>复制节点<span>Ctrl+C</span></button>
          <button className="cm-item" onClick={() => { pasteClipboard(menu.flow); setMenu(null); }}>粘贴<span>Ctrl+V</span></button>
          <div className="cm-subwrap">
            <button className="cm-item" onClick={() => setSubOpen(v => !v)}>
              <i style={{ background: 'transparent', border: '1.5px dashed var(--faint)', width: 5, height: 5 }} />添加节点
              <span>{subOpen ? '▾' : '▸'}</span>
            </button>
            {subOpen && (
              <div className="cm-submenu" style={menu.x > window.innerWidth - 380 ? { left: 'auto', right: 'calc(100% - 6px)' } : undefined}>
                {Object.entries(NODE_LABEL).filter(([t]) => PRIMARY_NODE_TYPES.includes(t)).map(([t, label]) => (
                  <button key={t} className="cm-item" onClick={() => { addNode(t, menu.flow); setMenu(null); }}>
                    <i style={{ background: NODE_COLOR[t] }} />{label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="cm-sep" />
          <button className="cm-item" onClick={() => { uploadRef.current?.click(); setMenu(null); }}>上传文本 / Word 文件…</button>
          <button className="cm-item" onClick={() => { imageUploadRef.current?.click(); setMenu(null); }}>上传图片…</button>
        </div>
      )}
      <input ref={uploadRef} type="file" accept=".txt,.md,.markdown,.docx" style={{ display: 'none' }} onChange={onUploadFile} />
      <input ref={imageUploadRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; addImageFile(f, menuRef.current?.flow || { x: 120, y: 120 }); }} />

      {modal?.type === 'settings' && (
        <SettingsModal store={store} brand={brand} mutateStore={mutateStore} toast={toast} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'kb' && (
        <KbModal brand={brand} mutateStore={mutateStore} toast={toast} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'assets' && (
        <AssetLibraryModal
          brand={brand}
          initialTab={modal.tab}
          mutateStore={mutateStore}
          api={api}
          toast={toast}
          onClose={() => setModal(null)}
          onUse={useAsset}
        />
      )}
      {modal?.type === 'profile' && (
        <ContentProfileModal profiles={store.settings.contentProfiles || SYSTEM_CONTENT_PROFILES} profileId={modal.profileId} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'rule' && (
        <RuleModal rules={store.settings.rules || SYSTEM_RULES} ruleId={modal.ruleId} scope={modal.scope} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'article' && (() => {
        const node = nodes.find(item => item.id === modal.nodeId);
        if (!node) return null;
        return <ArticleEditorModal
          node={node}
          onChange={updateNodeData}
          onClose={() => setModal(null)}
          onSave={saveArtifact}
          onExport={nodeId => setModal({ type: 'export', nodeId })}
        />;
      })()}
      {modal?.type === 'export' && (
        <ExportModal
          defaultName={deriveTitle(getNodeContent(modal.nodeId) || '')}
          onExport={opts => { exportNode(modal.nodeId, opts); setModal(null); }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'newBrand' && (
        <NewBrandModal onCreate={createBrand} onClose={() => setModal(null)} />
      )}
      {presetModal && <PresetLibraryModal store={store} initialPresetId={presetModal.presetId} mutateStore={mutateStore} toast={toast} onClose={() => setPresetModal(false)} />}

      <React.Suspense fallback={<div className="boot">正在打开监控…</div>}>
      {monitorSessions.map(sessionBrand => <MonitorPanel
        key={sessionBrand.id}
        brand={sessionBrand}
        api={api}
        onLogin={detectLogin}
        toast={toast}
        open={monitorOpen && brand?.id === sessionBrand.id}
        onClose={() => setMonitorOpen(false)}
      />)}
      </React.Suspense>
      <AgentPanel open={agentOpen} onClose={() => setAgentOpen(false)} onSubmit={askAgent} busy={agentBusy} messages={agentMessages} plan={agentPlan} onApprove={approveAgentPlan} onReject={resetAgentPlan} />
      <div className="toast-wrap" aria-live="polite" aria-atomic="false">
        {toasts.map(t => <div key={t.id} className="toast-item" role="status">{t.msg}</div>)}
      </div>
    </NodeCtx.Provider>
  );
}

const NODE_LABEL = { kb: '知识库节点', text: '文本节点', gen: '生成节点', link: '链接提取', structure: '内容结构分析节点', 'image-structure': '图片结构分析节点', img: '图片节点', detect: '检测节点' };
const PRIMARY_NODE_TYPES = ['kb', 'text', 'gen', 'link', 'img', 'detect'];
const NODE_COLOR = { kb: '#0F6E56', text: '#185FA5', gen: '#534AB7', link: '#0C447C', structure: '#7A4FA3', 'image-structure': '#B04A2F', img: '#993C1D', detect: '#8A5A00' };

export default function App() {
  return (
    <ReactFlowProvider>
      <AppInner />
    </ReactFlowProvider>
  );
}
