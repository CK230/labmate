import type { z } from 'zod';
import { HttpError } from './errors.js';

export const MODEL_INPUT_CHARS = 60000;

export type ModelRequest = {
  task: 'generatePlan' | 'answerQuestion' | 'proposeRevision' | 'analyzeCode' | 'summarizeExperiment' | 'readContext';
  system: string;
  user: string;
};
export type ModelCaller = (request: ModelRequest) => Promise<unknown>;

export const fitsContext = (system: string, input: unknown) =>
  system.length + JSON.stringify(input).length <= MODEL_INPUT_CHARS;

export function createModel(caller: ModelCaller) {
  return async function request<Schema extends z.ZodType>(
    task: ModelRequest['task'], system: string, input: unknown, schema: Schema,
  ): Promise<z.output<Schema>> {
    const user = JSON.stringify(input);
    if (system.length + user.length > MODEL_INPUT_CHARS) {
      throw new HttpError(400, '内容超出模型输入预算');
    }
    let raw: unknown;
    try {
      raw = await caller({ task, system, user });
    } catch (error) {
      throw new HttpError(503, error instanceof Error ? error.message : '模型调用失败，请重试', { cause: error });
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new HttpError(503, '模型返回的数据格式不正确，请重试', { cause: parsed.error });
    return parsed.data;
  };
}

export type Model = ReturnType<typeof createModel>;
