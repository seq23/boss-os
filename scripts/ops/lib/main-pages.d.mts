import type { MainPage } from "../../../src/shared/boss/searchWatch/mainPages.mjs";
import type { Got } from "./page-reads.mjs";
export function readMain(domain: string, known?: string[], o?: { get?: (url: string) => Promise<Got> }): Promise<{ ok: true; pages: MainPage[] } | { ok: false; why: string }>;
