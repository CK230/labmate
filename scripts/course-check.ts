import assert from 'node:assert/strict';
import { courseCatalog } from '../src/server/course-catalog.js';
import { cosine, embed } from '../src/server/embedding.js';

const questions = {
  'computer-networks': [
    ['tcp-handshake', 'TCP建立连接时为什么要进行三次握手，第三个确认有什么用？'],
    ['dns', '域名解析怎么得到 IP 地址，为什么改了记录有时还会解析到旧地址？'],
  ],
  'computer-graphics': [
    ['depth-buffer', '绘制重叠三角形时，深度缓冲如何决定哪个像素在前面？'],
    ['projection', '为什么透视投影中物体越远越小，正交投影也会这样吗？'],
  ],
  'neural-networks': [
    ['backpropagation', '神经网络的反向传播如何用链式法则计算前面层的梯度？'],
    ['overfitting', '训练误差降低、验证误差上升是什么问题，如何缓解过拟合？'],
  ],
  'big-data': [
    ['mapreduce', 'MapReduce 怎样让同一个单词的计数在 Reduce 阶段汇总？'],
    ['shuffle', 'Spark 的 Shuffle 为什么会因少数热点键出现数据倾斜？'],
  ],
  'operating-systems': [
    ['virtual-memory', '页表和 TLB 怎样把进程的虚拟地址转换为物理地址？'],
    ['deadlock', '两个线程以相反的顺序获取两把锁，为什么会死锁？'],
  ],
  algorithms: [
    ['binary-search', '怎样用二分查找在有序数组中找第一个不小于目标值的位置？'],
    ['dynamic-programming', '用动态规划计算爬楼梯的方案数，状态怎么定义和转移？'],
  ],
  databases: [
    ['acid', '数据库的事务有哪些 ACID 特性，转账为什么需要原子性？'],
    ['indexes', '数据库索引为什么能加快查询，又会给插入带来什么开销？'],
  ],
  'software-engineering': [
    ['test-levels', '单元测试、集成测试和端到端测试各验证什么？'],
    ['continuous-integration', '持续集成怎样在每次提交后发现构建和测试失败？'],
  ],
} satisfies Record<string, [cardId: string, question: string][]>;

const expandedQuestions = [
  ['computer-networks', 'DHCP 中继', '客户端与 DHCP 服务器不在同一个网段，什么设备能转交 DHCP 请求？'],
  ['computer-graphics', '多重采样覆盖', 'MSAA 如何通过对一个像素内多个子采样点判断覆盖来减轻锯齿？'],
  ['neural-networks', '梯度检查', '如何用中心有限差分数值估算导数并校验自动微分的梯度？'],
  ['big-data', '蓄水池抽样', '面对不知道总长度的数据流，如何在固定内存里维护均匀样本？'],
  ['operating-systems', '写时复制', 'fork 后父子进程为什么能共享页面，什么时候才会复制物理页？'],
  ['algorithms', '树状数组', '树状数组如何利用最低置一位进行对数级前缀和查询？'],
  ['databases', '写偏差', '在快照隔离下两个事务各修改不同的行，如何会共同破坏跨行约束？'],
  ['software-engineering', '金丝雀发布', '如何先只让少量生产请求使用新版本，观察指标后再逐渐放量？'],
] as const;

assert.equal(courseCatalog.length, 8);
assert.equal(new Set(courseCatalog.map(course => course.id)).size, 8);

const index: { courseId: string; cardId: string; vector: Float32Array }[] = [];
for (const course of courseCatalog) {
  assert.equal(course.cards.length, 200, course.name);
  assert.equal(new Set(course.cards.map(card => card.id)).size, 200, course.name);
  assert.equal(new Set(course.cards.map(card => card.title)).size, 200, course.name);
  assert.equal(new Set(course.cards.map(card => card.content)).size, 200, course.name);
  for (const card of course.cards) {
    index.push({ courseId: course.id, cardId: card.id, vector: await embed(card.content) });
  }
}

async function search(question: string, selected: string[]) {
  const query = await embed(question);
  return index.filter(item => selected.includes(item.courseId))
    .map(item => ({ ...item, score: cosine(query, item.vector) }))
    .filter(item => item.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, 3);
}

for (const [course, examples] of Object.entries(questions)) {
  for (const [cardId, question] of examples) {
    const ranked = await search(question, [course]);
    const match = ranked.findIndex(item => item.cardId === cardId);
    assert.ok(match >= 0, `${course}/${cardId} 未进入 Top 3，命中 ${ranked.map(item => item.cardId).join('、')}`);
    console.log(`${course}/${cardId} — 第 ${match + 1} 名，${ranked[match].score.toFixed(3)}`);
  }
}

for (const [course, title, question] of expandedQuestions) {
  const card = courseCatalog.find(item => item.id === course)?.cards.find(item => item.title === title);
  assert.ok(card, title);
  const match = (await search(question, [course])).findIndex(item => item.cardId === card.id);
  assert.ok(match >= 0, `${course}/${title} 未进入 Top 3`);
  console.log(`${course}/${title} — 第 ${match + 1} 名`);
}

const handshake = questions['computer-networks'][0][1];
const mixed = await search(handshake, ['computer-networks', 'databases']);
assert.equal(mixed[0]?.cardId, 'tcp-handshake');
assert.ok(mixed.every(item => item.courseId === 'computer-networks' || item.courseId === 'databases'));
assert.deepEqual(await search(handshake, []), []);
assert.deepEqual(await search('苹果派的酥皮应该烤多久？', courseCatalog.map(course => course.id)), []);
console.log('课程检索通过：8 门课程，每门 200 条知识，24 条命中样例，另验证多选、未选和无关查询。');
