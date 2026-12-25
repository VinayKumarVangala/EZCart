import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  RABBITMQ_URL: z.string().min(1),
  /** Empty turns SearchSmart off; search then uses the database only. */
  SEARCHSMART_URL: z.union([z.literal(''), z.url()]).default(''),
  PSEUDONYM_SECRET: z.string().min(16),
  API_PORT: z.coerce.number().int().default(4000),
  METRICS_PORT: z.coerce.number().int().default(9464),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  DEV_PANEL_ENABLED: z.stringbool().default(false),
  /** Proxies between the client and the API: 1 for the web tier, 2 with a load balancer in front. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(40).default(12),
  /** Prefix for exchange and queue names, so environments can share a broker. */
  MESSAGING_NAMESPACE: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .default('ezcart'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  // Report variable names only; values may be secrets.
  if (!parsed.success)
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')} (${i.message})`).join(', ')}. Run "npm run setup".`);
  return parsed.data;
}
