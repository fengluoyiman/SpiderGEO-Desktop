import { useCallback, useEffect, useRef } from 'react';
import { migrateWorkflow } from './seed.js';

export function useWorkflowHistory(nodes, nodesRef, edgesRef, editGraph, toast) {
  /* ── 撤销/重做：快照式历史栈（80ms 合并连续结构操作；文本编辑 600ms 防抖入栈） ── */
  const HISTORY_MAX = 60;
  const pastRef = useRef([]);
  const futureRef = useRef([]);
  const presentRef = useRef(null);
  const histInitRef = useRef(false);
  const commitTimerRef = useRef();
  const textCommitTimerRef = useRef();
  const takeSnap = () => JSON.stringify({ n: nodesRef.current, e: edgesRef.current });

  const pushHistory = () => {
    const snap = takeSnap();
    if (presentRef.current === null) { presentRef.current = snap; return; }
    if (snap === presentRef.current) return;
    pastRef.current.push(presentRef.current);
    if (pastRef.current.length > HISTORY_MAX) pastRef.current.shift();
    presentRef.current = snap;
    futureRef.current = [];
  };
  /* 结构操作完成后 80ms 入栈（此时 React 已提交新状态） */
  const scheduleCommit = useCallback(() => {
    clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(pushHistory, 80);
  }, []);
  /* 文本编辑 600ms 防抖入栈（连打字合并为一条历史） */
  const scheduleTextCommit = useCallback(() => {
    clearTimeout(textCommitTimerRef.current);
    textCommitTimerRef.current = setTimeout(pushHistory, 600);
  }, []);

  useEffect(() => {  // 工作流首次加载：初始化基线快照
    if (!histInitRef.current && nodes.length) {
      histInitRef.current = true;
      presentRef.current = takeSnap();
    }
  }, [nodes]);

  const resetHistory = useCallback(() => {
    clearTimeout(commitTimerRef.current);
    clearTimeout(textCommitTimerRef.current);
    pastRef.current = []; futureRef.current = [];
    presentRef.current = null; histInitRef.current = false;
  }, []);

  const applySnap = useCallback(snap => {
    const { n, e } = JSON.parse(snap);
    editGraph(w => ({ ...w, ...migrateWorkflow({ nodes: n, edges: e }) }));
  }, [editGraph]);

  const undo = useCallback(() => {
    if (!pastRef.current.length) return toast('没有可撤销的操作');
    futureRef.current.unshift(presentRef.current);
    presentRef.current = pastRef.current.pop();
    applySnap(presentRef.current);
    toast('已撤销');
  }, [applySnap, toast]);

  const redo = useCallback(() => {
    if (!futureRef.current.length) return toast('没有可重做的操作');
    pastRef.current.push(presentRef.current);
    presentRef.current = futureRef.current.shift();
    applySnap(presentRef.current);
    toast('已重做');
  }, [applySnap, toast]);
  return { scheduleCommit, scheduleTextCommit, resetHistory, undo, redo };
}
