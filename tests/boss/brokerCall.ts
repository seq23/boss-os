// A tool call as the Mac broker sends it once her own typed words were judged to ask (scripts/ops/lib/owner-authority.mjs).
// These tests are about what happens after she asked. The refusals without it are pinned in agentInjection.test.ts.
import { simoneTool as workerTool } from "../../src/worker/boss/agents/simoneTools";

export const simoneTool: typeof workerTool = (env, request, now) => workerTool(env, { authority: "OWNER_ASKED", ...request }, now);
