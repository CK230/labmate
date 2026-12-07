import { config } from './config.js';
import type { ModelCaller } from './model.js';

export const callDeepSeek: ModelCaller = async ({ system, user }) => {
  if (!config.apiKey) throw new Error('尚未配置 DEEPSEEK_API_KEY，请在 project/.env 中填写后重试');
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model, response_format: { type: 'json_object' },
          // deepseek-flash 为推理模型，max_tokens 同时计入 reasoning 与正文；
          // 8192 在代码分析等复杂任务上会被思考过程耗尽，导致正文为空。
          max_tokens: 32768, temperature: 0.2, stream: false,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(90000),
      });
      if (!response.ok) {
        const body = await response.text();
        const error = new Error(`DeepSeek 请求失败 (${response.status})：${body.slice(0, 240)}`);
        if (response.status !== 429 && response.status < 500) throw error;
        lastError = error;
        continue;
      }
      const body = await response.json() as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
      const choice = body.choices?.[0];
      if (!choice?.message?.content || choice.finish_reason !== 'stop') throw new Error('DeepSeek 返回为空或内容未完整生成，请重试');
      try { return JSON.parse(choice.message.content); }
      catch { throw new Error('DeepSeek 返回内容不是有效 JSON，请重试'); }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (attempt === 0 && (/fetch|timeout|aborted/i.test(lastError.message))) continue;
      break;
    }
  }
  throw lastError || new Error('DeepSeek 调用失败');
};
