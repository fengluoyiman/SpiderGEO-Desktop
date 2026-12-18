// 只读取 Markdown 指令和单行元数据，不解析脚本、依赖或文件路径。
export function readWritingSkill(source, filename = 'SKILL.md') {
  if (!/\.(md|markdown)$/i.test(filename)) throw new Error('请选择 Markdown 文件');
  let body = String(source ?? '').replace(/\r\n?/g, '\n').trim();
  const meta = {};
  if (/^---[ \t]*\n/.test(body)) {
    const header = body.match(/^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m);
    if (!header) throw new Error('文件开头缺少结束行 ---');
    for (const line of header[1].split('\n')) {
      const field = line.match(/^(name|description):[ \t]*(.+)$/);
      if (!field) continue;
      const value = field[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (!/^[>|][-+]?$/.test(value)) meta[field[1]] = value;
    }
    body = body.slice(header[0].length).trim();
  }
  if (!body || body.includes('\0')) throw new Error('请检查 Skill 文件中的写作指令');
  if (body.length > 10000) throw new Error('写作指令超过 10000 字符，请精简后再导入');
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  return {
    name: meta.name || title || filename.replace(/\.(md|markdown)$/i, ''),
    description: meta.description || '从 Markdown 导入的写作 Skill',
    instruction: body,
  };
}
