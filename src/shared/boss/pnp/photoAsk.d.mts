/** Types for the monthly Porch & Party photo ask to Valerie. See photoAsk.mjs. */
export const NOTHING_NEW_DAYS: number;
export const ASK_EVERY_DAYS: number;
export const STUDIO_URL: string;
export const PHOTO_ASK_TO: string;
export function photoAskDue(input: { newest: number | null; lastAsked: number | null; now: number }): { ask: boolean; days: number | null; why: string };
export function photoAskEmail(input: { days: number | null; now?: number }): { to: string; subject: string; why: string; owner: { layout: string; why: string; act: string }; layout: { happened: string; decideTitle: string; decide: { title: string; body: string }[]; details: string[]; aiLine: string } };
export const STUDIO_PHOTOS_SQL: string;
export function d1Time(value: string | null | undefined): number | null;
