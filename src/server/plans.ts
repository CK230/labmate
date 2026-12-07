import { randomUUID } from 'node:crypto';
import type { Plan, PlanDraft } from './schema.js';

export function assignStepIds(
  draft: PlanDraft, current?: Plan, used: ReadonlySet<string> = new Set(), options: { keepUnusedIds?: boolean } = {},
): Plan {
  const previous = new Map(current?.steps.map(step => [step.id, step]));
  const reserved = new Set([...used, ...previous.keys(), ...draft.steps.map(step => step.id)]);
  const assigned = new Set<string>();

  const steps = draft.steps.map(step => {
    const old = step.id ? previous.get(step.id) : undefined;
    const unchanged = old && old.title === step.title && old.instruction === step.instruction && old.check === step.check;
    const unused = step.id && options.keepUnusedIds && !old && !used.has(step.id);
    let stepId = step.id;
    if (!stepId || assigned.has(stepId) || !(unchanged || unused)) {
      do { stepId = randomUUID(); } while (reserved.has(stepId));
      reserved.add(stepId);
    }
    assigned.add(stepId);
    return { ...step, id: stepId };
  });
  return { ...draft, steps };
}
