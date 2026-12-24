import type { Env as BossEnv } from "../../src/worker/boss/env";
import type { D1Migration } from "cloudflare:test";

/*
 * What `env` from "cloudflare:test" (and "cloudflare:workers") holds in these suites. The plugin types it
 * as the global `Cloudflare.Env`, which these tests extend with the Boss bindings (the old pool took a
 * `ProvidedEnv` for the same thing).
 */
declare global {
  namespace Cloudflare {
    interface Env extends BossEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
