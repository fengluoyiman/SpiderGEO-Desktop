import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readWritingSkill } from '../src/writingSkill.mjs';
import { buildContentProfiles, importContentProfiles } from '../src/contentProfiles.mjs';

test('SKILL.md 只读取名称、描述和正文，重启后仍能选用', () => {
  const skill = readWritingSkill('\uFEFF---\r\nname: "选购指南"\r\ndescription: 按场景对比\r\nhooks: ignored\r\n---\r\n# 写作方法\r\n逐项说明');
  const profiles = importContentProfiles(skill);
  const stored = buildContentProfiles({ profiles }).find(p => p.id === profiles[0].id);
  assert.equal(stored.name, '选购指南');
  assert.equal(stored.description, '按场景对比');
  assert.equal(stored.instruction, '# 写作方法\n逐项说明');
  assert.equal(stored.system, false);
  assert.equal(stored.hooks, undefined);
});

test('无元数据时使用标题或文件名，错误文件不会静默截断', () => {
  assert.equal(readWritingSkill('# 品牌问答\n回答客户疑问').name, '品牌问答');
  assert.equal(readWritingSkill('先列清单', '清单.markdown').name, '清单');
  assert.throws(() => readWritingSkill('---\nname: x\n---\n'), /写作指令/);
  assert.throws(() => readWritingSkill('---\nname: x'), /结束行/);
  assert.throws(() => readWritingSkill('文'.repeat(10001)), /10000/);
  assert.throws(() => readWritingSkill('code', 'skill.js'), /Markdown/);
});

test('Windows 安装包名称、版本和公开下载链接一致', () => {
  const json = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
  const pkg = json('../package.json');
  const lock = json('../package-lock.json');
  assert.equal(pkg.version, lock.version);
  assert.equal(pkg.version, lock.packages[''].version);
  assert.equal(pkg.build.win.target, 'nsis');
  const name = pkg.build.nsis.artifactName.replace('${version}', pkg.version).replace('${arch}', 'x64').replace('${ext}', 'exe');
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes('/releases/download/v' + pkg.version + '/' + name));
  assert.match(readme, /SKILL\.md/);
});
