// Cron Worker: deletes dedupe rows from past days even when the blog gets no traffic.
import { prune } from "../functions/api/view";

export default {
  async scheduled(_controller, env) {
    await prune(env.DB).run();
  },
} satisfies ExportedHandler<{ DB: D1Database }>;
