import { z } from 'zod';

export const stepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  instruction: z.string().min(1),
  check: z.string().min(1),
  sourceChunkIds: z.array(z.string()).default([]),
});
export const planSchema = z.object({
  goal: z.string().min(1),
  prerequisites: z.array(z.string()).default([]),
  steps: z.array(stepSchema).min(1),
  acceptanceCriteria: z.array(z.string()).default([]),
  pitfalls: z.array(z.string()).default([]),
});
export const answerSchema = z.object({
  answer: z.string().min(1),
  suggestedActions: z.array(z.string()).default([]),
  referenceChunkIds: z.array(z.string()).default([]),
  inference: z.string().default(''),
  errorCategory: z.enum(['环境问题', '语法错误', '逻辑错误', '手册有误']).nullable().default(null),
});
export const reviewSchema = z.object({
  summary: z.string().min(1),
  strengths: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  suggestions: z.array(z.string()).default([]),
});
export type Plan = z.infer<typeof planSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type Review = z.infer<typeof reviewSchema>;

export type Chunk = { id: string; manualId: string; locator: string; content: string; embedding?: Buffer };
export type MessageKind = 'question' | 'debug' | 'revision';
