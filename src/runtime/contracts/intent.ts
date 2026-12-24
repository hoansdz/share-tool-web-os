import { z } from "zod";

export const INTENT_ACTION_RE = /^[a-z][a-z0-9]*(\.[a-z0-9]+)+$/;
export const MAX_INTENT_DATA = 1_000_000;
export const MAX_INTENT_RESULT = 1_000_000;
export const TEXT_EDIT_ACTION = "text.edit";

export const textEditSchema = z.object({
  text: z.string().max(500_000),
  title: z.string().max(200).default(""),
  minWords: z.number().int().min(0).max(100_000).default(0),
});

export type TextEditRequest = z.infer<typeof textEditSchema>;

export interface IntentRequest {
  action: string;
  data: string;
  callerName: string;
}

export type IntentErrorCode =
  | "CANCELLED"
  | "NO_HANDLER"
  | "BUSY"
  | "INVALID"
  | "UNSUPPORTED"
  | "FAILED";
