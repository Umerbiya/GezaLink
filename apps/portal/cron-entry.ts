// Cloudflare Workers Cron Triggers invoke a `scheduled` handler on the Worker's
// default export — but `opennextjs-cloudflare build` only emits a `fetch` handler
// in `.open-next/worker.js`. Deploying that file directly (as `wrangler.jsonc`'s
// `main` used to) means `triggers.crons` has nothing to call: the schedules in
// `vercel.json` are inert here since this app deploys to Cloudflare Workers, not
// Vercel.
//
// This wraps the generated worker with a `scheduled` handler that dispatches each
// trigger to its Next.js cron route via a self-invocation of the same worker's
// `fetch` (no real network hop — `/api/cron/*` is excluded from the i18n/RBAC
// middleware matcher in `src/middleware.ts`, so this reaches the route handler
// directly). Schedules mirror `vercel.json`.
//
// @ts-expect-error: only resolvable after `opennextjs-cloudflare build`
import openNextWorker from './.open-next/worker.js';

const CRON_ROUTES: Record<string, string[]> = {
  '*/5 * * * *': ['/api/cron/contact-attempt-expiry', '/api/cron/mirror-to-r2'],
  '*/15 * * * *': ['/api/cron/showing-reminder', '/api/cron/sla-breach', '/api/cron/notifications'],
  // Offer SLA ghost ladder (§4) runs hourly so 12h/48h/5d transitions fire promptly.
  '0 * * * *': ['/api/cron/boost-expiry', '/api/cron/offer-expiry'],
  '15 * * * *': ['/api/cron/fomo-closeout'],
  '30 * * * *': ['/api/cron/notify-saved-searches'],
  '45 * * * *': ['/api/cron/reserve-expiry'],
  '0 2 * * *': ['/api/cron/listing-lifecycle'],
  '0 3 * * *': ['/api/cron/lease-renewal'],
  '0 5 * * *': ['/api/cron/media-reconcile'],
};

export default {
  ...openNextWorker,
  async scheduled(event: { cron: string }, env: Record<string, string>, ctx: ExecutionContext) {
    const paths = CRON_ROUTES[event.cron] ?? [];
    await Promise.all(
      paths.map(async (path) => {
        const request = new Request(`https://gezalink-portal.internal${path}`, {
          headers: env.CRON_SECRET ? { 'x-cron-secret': env.CRON_SECRET } : {},
        });
        try {
          const response = await openNextWorker.fetch(request, env, ctx);
          if (!response.ok) {
            console.error(`[cron] ${path} failed: ${response.status} ${await response.text()}`);
          }
        } catch (err) {
          console.error(`[cron] ${path} threw:`, err);
        }
      })
    );
  },
};
