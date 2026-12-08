// `fx-rate` job: the NBP USD/PLN average rate, once a working day (D151).
import { refreshUsdPln } from "../../lib/fx.js";

export function fxRate(log) {
  return async ([job]) => {
    const got = await refreshUsdPln({ jobId: job.id });
    log.info("fx rate", got);
    return got;
  };
}
