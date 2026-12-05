import { embed, rankChunks, vectorBuffer } from '../src/server/embedding.js';

const texts = [
  '用 Python open 函数读取 input.txt 并统计行数',
  '先安装 ROS2 并配置环境变量',
  '使用 git 提交实验代码',
];
const chunks = await Promise.all(texts.map(async (content, index) => ({
  id: String(index), manualId: 'smoke', locator: `测试段落 ${index + 1}`, content,
  embedding: vectorBuffer(await embed(content)),
})));
const query = await embed('怎样读取文件并计算有多少行？', true);
const first = rankChunks(query, chunks, 1)[0];
if (query.length !== 512 || first.id !== '0') throw new Error('BGE 向量检索自检失败');
console.log(`BGE 向量检索正常：${query.length} 维；首位命中“${first.content}”`);
