import { z } from 'zod';

export const stepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  instruction: z.string().min(1),
  check: z.string().min(1),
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
});
export const codeCategories = ['语法错误', '逻辑错误', '运行风险', '环境配置', '手册偏差', '代码质量'] as const;
export const codeFindingSchema = z.object({
  file: z.string().min(1),
  lineStart: z.number().int().nonnegative().nullable().default(null),
  lineEnd: z.number().int().nonnegative().nullable().default(null),
  severity: z.enum(['高', '中', '低']),
  category: z.enum(codeCategories),
  title: z.string().min(1),
  detail: z.string().min(1),
  suggestion: z.string().min(1),
});
export const codeAnalysisSchema = z.object({
  answer: z.string().default(''),
  summary: z.string().default(''),
  findings: z.array(codeFindingSchema).max(20).default([]),
  planAlignment: z.string().default(''),
});
export const reportNarrativeSchema = z.object({
  summary: z.string().min(1),
  strengths: z.array(z.string()).default([]),
  weaknesses: z.array(z.string()).default([]),
  suggestions: z.array(z.string()).default([]),
});
export type Plan = z.infer<typeof planSchema>;
export const planDraftSchema = planSchema.extend({
  steps: z.array(stepSchema.extend({ id: z.string().optional() })).min(1),
});
export type PlanDraft = z.infer<typeof planDraftSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type CodeFinding = z.infer<typeof codeFindingSchema>;
export type CodeAnalysis = z.infer<typeof codeAnalysisSchema>;
export type ReportNarrative = z.infer<typeof reportNarrativeSchema>;

export type Chunk = { id: string; manualId: string; locator: string; content: string; embedding?: Buffer };
