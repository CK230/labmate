import test from 'node:test';
import assert from 'node:assert/strict';
import { experimentPath, parseHash } from '../src/client/router.ts';

test('哈希路由可解析首页、方案、问答详情与版本详情', () => {
  assert.deepEqual(parseHash(''), { page: 'home' });
  assert.deepEqual(parseHash('#/'), { page: 'home' });
  assert.deepEqual(parseHash('#/experiments/exp-1'), { page: 'plan', experimentId: 'exp-1' });
  assert.deepEqual(parseHash('#/experiments/exp-1/assistant'), { page: 'assistant', experimentId: 'exp-1' });
  assert.deepEqual(parseHash('#/experiments/exp-1/assistant/msg-1'), { page: 'assistant', experimentId: 'exp-1', detailId: 'msg-1' });
  assert.deepEqual(parseHash('#/experiments/exp-1/versions/2'), { page: 'versions', experimentId: 'exp-1', detailId: '2' });
  assert.deepEqual(parseHash('#/experiments/exp-1/unknown'), { page: 'home' });
});

test('路由生成会编码动态片段并可还原', () => {
  const path = experimentPath('实验/1', 'code', '分析 1');
  assert.equal(path, '/experiments/%E5%AE%9E%E9%AA%8C%2F1/code/%E5%88%86%E6%9E%90%201');
  assert.deepEqual(parseHash(`#${path}`), { page: 'code', experimentId: '实验/1', detailId: '分析 1' });
});
