import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const nodes = readFileSync(new URL('../src/nodes.jsx', import.meta.url), 'utf8');
const editor = readFileSync(new URL('../src/ArticleEditorModal.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('生成节点和文本结果都能打开全文阅读编辑窗口', () => {
  assert.match(app, /import ArticleEditorModal from '\.\/ArticleEditorModal\.jsx'/);
  assert.match(app, /openArticleEditor: nodeId => setModal\(\{ type: 'article', nodeId \}\)/);
  assert.match(app, /modal\?\.type === 'article'/);
  assert.match(app, /onChange=\{updateNodeData\}/, 'editor edits must update the real canvas node');
  assert.equal(nodes.match(/ctx\.openArticleEditor\(id\)/g)?.length >= 4, true, 'both preview and action menu should open the editor for both text node types');
  assert.match(nodes, /aria-label="查看并编辑文章"/);
  assert.match(nodes, /'文章正在生成，完成后即可编辑' : '查看并编辑生成结果'/);
});

test('全文窗口提供大面积可编辑正文并将修改写回对应字段', () => {
  assert.match(editor, /role="dialog"/);
  assert.match(editor, /aria-modal="true"/);
  assert.match(editor, /aria-label="文章正文，可直接修改"/);
  assert.match(editor, /className="article-editor-textarea"/);
  assert.match(editor, /onChange=\{update\}/);
  assert.match(editor, /onChange\(node\.id, \{ \[contentKey\]: event\.target\.value \}\)/);
  assert.match(editor, /const contentKey = isResult \? 'content' : 'result'/);
  assert.match(editor, /value=\{content\}/, 'the textarea must be controlled by current node content');
  assert.match(editor, /event\.key === 'Escape'/);
  assert.match(editor, /完成编辑/);
});

test('全文编辑器支持保留换行、纵向滚动和自适应大窗口', () => {
  assert.match(css, /\.article-editor-modal\{[^}]*width:min\(1200px,100%\)/);
  assert.match(css, /\.article-editor-modal\{[^}]*height:100%/);
  assert.match(css, /\.article-editor-textarea\{[^}]*flex:1/);
  assert.match(css, /\.article-editor-textarea\{[^}]*min-height:0/);
  assert.match(css, /\.article-editor-textarea\{[^}]*resize:none/);
  assert.match(css, /\.article-editor-textarea\{[^}]*overflow-y:auto/);
  assert.match(css, /\.article-editor-textarea\{[^}]*font-size:16px/);
  assert.match(css, /\.article-editor-textarea\{[^}]*line-height:1\.9/);
});

test('节点框架紧凑并扩大输入和文章预览区域', () => {
  assert.match(css, /\.react-flow__node\.wide\{width:380px\}/, 'generation nodes should provide a wider editing area');
  assert.match(css, /\.node-body\{padding:7px\}/, 'node body padding should be compact');
  assert.match(css, /\.node-head\{min-height:34px;padding:0 9px/, 'node header should not consume excessive height');
  assert.match(css, /\.node-requirement\{min-height:148px;/, 'generation input should be tall enough for requirements');
  assert.match(css, /\.node textarea\{min-height:150px;/, 'text input should have more usable space');
  assert.match(css, /\.action-dock\{min-height:40px;margin:7px -7px -7px;padding:5px 7px/, 'node toolbar should be compact');
  assert.match(css, /\.node\{border:1px solid[^}]*border-radius:10px;box-shadow:0 3px 12px/, 'heavy frame and elevation should be reduced');
});
