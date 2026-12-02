// `maintenance` job (every 10 minutes): sweepers for rows that a crash left
// half-done. Each step is idempotent.
import { markStaleApiCalls } from "../../lib/costs.js";
import { requeueStaleWebhooks } from "../../lib/polar-webhooks.js";

export function maintenance(log, steps = defaultSteps()) {
  return async () => {
    for (const [name, step] of Object.entries(steps)) {
      const count = await step();
      if (count) log.info("maintenance", { step: name, count });
    }
  };
}

function defaultSteps() {
  return {
    staleApiCalls: () => markStaleApiCalls(),
    staleWebhooks: () => requeueStaleWebhooks(),
  };
}
