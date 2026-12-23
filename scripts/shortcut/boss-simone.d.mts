export const DOOR_URL: string;
export const ASK_PROMPT: string;
export const KEY_QUESTION: string;
export function shortcut(): {
  WFWorkflowImportQuestions: { ActionIndex: number; ParameterKey: string; Text: string; DefaultValue: string }[];
  WFWorkflowActions: { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: Record<string, any> }[];
};
export function plist(): string;
