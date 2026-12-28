import { z } from 'zod';

import type { TemplateSlot } from './pipeline-template-types';

export const PIPELINE_NAME_FIELD = '__pipelineName';

// A slot's presence check. Optional slots accept anything; a comma-separated list needs one
// non-blank entry (",," must not pass).
const requiredSlotSchema = (slot: TemplateSlot, isList: boolean): z.ZodType<string> => {
  if (!slot.required) {
    return z.string();
  }
  if (isList) {
    return z.string().refine((v) => v.split(',').some((part) => part.trim()), `${slot.label} is required`);
  }
  return z.string().min(1, `${slot.label} is required`);
};

const slotSchema = (slot: TemplateSlot): z.ZodTypeAny => {
  const isList = slot.kind === 'string' && Boolean(slot.list);
  const entryPattern = slot.kind === 'string' ? slot.entryPattern : undefined;

  let field = requiredSlotSchema(slot, isList);
  if (entryPattern) {
    // Validate each trimmed entry; blanks are the required check's concern, not the pattern's.
    const entriesOf = (v: string) =>
      (isList ? v.split(',') : [v]).flatMap((part) => {
        const entry = part.trim();
        return entry ? [entry] : [];
      });
    field = field.refine((v) => entriesOf(v).every((entry) => entryPattern.regex.test(entry)), entryPattern.message);
  }
  return slot.required ? field : field.optional().default('');
};

// Slot validation rules (required, list entries, entryPattern) live here.
export const buildSchema = (slots: TemplateSlot[]) => {
  const shape: Record<string, z.ZodTypeAny> = {
    [PIPELINE_NAME_FIELD]: z.string().min(1, 'Pipeline name is required'),
  };
  for (const slot of slots) {
    shape[slot.id] = slotSchema(slot);
  }
  return z.object(shape);
};
