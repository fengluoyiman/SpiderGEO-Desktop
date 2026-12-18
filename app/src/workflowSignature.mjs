export function workflowSignature(nodes, edges) {
  const nodeState = nodes.map(node => [
    node.id, node.type, node.position?.x, node.position?.y,
    node.data?.content,
    /* 仅忽略流式中间结果；完成、中断及人工修改后的正文都必须持久化。 */
    node.data?.state === 'running' ? '' : node.data?.result,
    node.data?.topic,
    node.data?.words,
    node.data?.count,
    node.data?.format,
    node.data?.url,
    node.data?.prompt,
    node.data?.referencePath,
    node.data?.assetId,
    node.data?.assetPath,
    (node.data?.imageSources || []).map(source => [source.assetId, source.path, source.role, source.name]),
    node.data?.assetRole,
    node.data?.referencePrompt,
    node.data?.sourceAssetId,
    node.data?.referenceAnalysisState,
    node.data?.referenceAnalysisError,
    node.data?.referenceAnalysis,
    node.data?.ratio,
    node.data?.state,
    node.data?.presetId,
    node.data?.ruleId,
    node.data?.profileId,
    node.data?.genMode,
    node.data?.autoRefine,
    node.data?.llmId,
    node.data?.requirement,
    (node.data?.images || []).map(image => image.path),
  ]);
  const edgeState = edges.map(edge => [edge.id, edge.source, edge.target, edge.sourceHandle, edge.targetHandle]);
  return JSON.stringify([nodeState, edgeState]);
}
