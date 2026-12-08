import { readFile, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = '/private/tmp/labmate-eval-1207';
const manuals = JSON.parse(await readFile(`${root}/manuals.json`, 'utf8'));
const rubrics = [];
const dimensions = { 目:'目标与必做任务', 前:'前置条件', 操:'操作过程', 验:'产物与验收' };
for (const group of ['pilot', 'formal']) {
  try { await access(`${root}/${group}.txt`); } catch { continue; }
  const input = await readFile(`${root}/${group}.txt`, 'utf8');
  for (const block of input.trim().split(/(?=^\[)/m).filter(Boolean)) {
    const [heading, ...lines] = block.trim().split('\n');
    const [index, id, title, domain, environment] = heading.slice(1,-1).split('|');
    const file = manuals[Number(index)].name;
    const items = lines.filter(line => line.trim()).map((line,i) => {
      const [dimension, flag, source, standard] = line.split('|');
      if (!dimensions[dimension] || !['0','1'].includes(flag) || !source || !standard) throw new Error(line);
      return { id: `${id}-${String(i+1).padStart(2,'0')}`, dimension: dimensions[dimension], critical: flag === '1', source, standard };
    });
    rubrics.push({ id, title, domain, group, environment, file, items });
  }
  const digest = createHash('sha256').update(input).digest('hex');
  console.log(group, digest);
}
if (new Set(rubrics.map(row=>row.id)).size !== rubrics.length) throw new Error('Duplicate ids');
await writeFile(`${root}/rubrics.json`, JSON.stringify(rubrics,null,2)+'\n');
console.log(`${rubrics.length} cases, ${rubrics.flatMap(row=>row.items).length} rubric items`);
