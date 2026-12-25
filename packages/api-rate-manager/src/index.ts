/**
 * ApiRateManager: request-rate decisions. It knows nothing about HTTP; the API gateway maps
 * requests to (key, policy) pairs and turns decisions into responses.
 */
export interface Policy {
  name: string;
  /** Sustained allowance: `limit` requests per `periodMs`. */
  limit: number;
  periodMs: number;
  /** Requests that may arrive back to back. Defaults to `limit`. */
  burst?: number;
}
export interface Check {
  /** Caller identity within the policy, e.g. an IP address or a user id. */
  key: string;
  policy: Policy;
}
export interface Decision {
  allowed: boolean;
  /** Policy that denied the request, or the one closest to its limit. */
  policy: string;
  limit: number;
  remaining: number;
  /** 0 when allowed. */
  retryAfterMs: number;
  source: 'redis' | 'local';
}
export interface Limiter {
  /** Consumes one request from every check, or from none if any would be exceeded. */
  consume(checks: readonly Check[]): Promise<Decision>;
}

export function validatePolicy(p: Policy): void {
  const ok = (n: number) => Number.isInteger(n) && n > 0;
  if (!ok(p.limit) || !ok(p.periodMs) || (p.burst !== undefined && !ok(p.burst))) throw new RangeError(`invalid rate policy ${p.name}`);
}

/**
 * GCRA in microseconds. A key's whole state is one number, the theoretical arrival time (TAT).
 * It admits exactly what a token bucket of size `burst` refilled at limit/period would.
 */
const interval = (p: Policy) => Math.ceil((p.periodMs * 1000) / p.limit);
const burstOf = (p: Policy) => p.burst ?? p.limit;

function decide(tats: (number | undefined)[], checks: readonly Check[], now: number) {
  let tightest = { index: 0, remaining: Infinity };
  let denied: { index: number; wait: number } | null = null;
  const next: number[] = [];
  checks.forEach(({ policy }, i) => {
    const t = interval(policy);
    const tat = Math.max(tats[i] ?? 0, now);
    const wait = tat + t - (now + t * burstOf(policy));
    if (wait > 0) {
      if (!denied || wait > denied.wait) denied = { index: i, wait };
      return;
    }
    next.push(tat + t);
    const remaining = Math.floor((now + t * burstOf(policy) - (tat + t)) / t);
    if (remaining < tightest.remaining) tightest = { index: i, remaining };
  });
  return { denied: denied as { index: number; wait: number } | null, tightest, next };
}

/**
 * In-process limiter. Correct for one process; used as the fallback when Redis is unreachable.
 * Memory is bounded: when `maxKeys` is reached, expired keys go first, then the least recently used.
 */
export class LocalLimiter implements Limiter {
  private readonly tats = new Map<string, number>();
  constructor(
    private readonly maxKeys = 50_000,
    private readonly nowMicros: () => number = () => Date.now() * 1000,
  ) {}

  get size() {
    return this.tats.size;
  }

  async consume(checks: readonly Check[]): Promise<Decision> {
    return this.consumeSync(checks);
  }

  consumeSync(checks: readonly Check[]): Decision {
    if (checks.length === 0) throw new RangeError('at least one check is required');
    const now = this.nowMicros();
    const keys = checks.map((c) => `${c.policy.name}:${c.key}`);
    const { denied, tightest, next } = decide(
      keys.map((k) => this.tats.get(k)),
      checks,
      now,
    );
    if (denied) return toDecision(checks[denied.index]!.policy, false, 0, denied.wait, 'local');
    keys.forEach((k, i) => {
      this.tats.delete(k);
      this.tats.set(k, next[i]!);
    });
    if (this.tats.size > this.maxKeys) this.shrink(now);
    return toDecision(checks[tightest.index]!.policy, true, tightest.remaining, 0, 'local');
  }

  private shrink(now: number) {
    for (const [k, tat] of this.tats) if (tat <= now) this.tats.delete(k);
    for (const k of this.tats.keys()) {
      if (this.tats.size <= this.maxKeys * 0.9) break;
      this.tats.delete(k);
    }
  }
}

const toDecision = (p: Policy, allowed: boolean, remaining: number, waitMicros: number, source: Decision['source']): Decision => ({
  allowed,
  policy: p.name,
  limit: p.limit,
  remaining,
  retryAfterMs: Math.ceil(waitMicros / 1000),
  source,
});

/** The two commands this package needs; an ioredis client satisfies it. */
export interface RedisEval {
  evalsha(sha: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/**
 * Same algorithm, executed atomically inside Redis and timed by the Redis clock, so concurrent API
 * instances with skewed clocks still share one correct limit. Keys expire once their TAT passes.
 */
export const GCRA_LUA = `
local t = redis.call('TIME')
local now = t[1] * 1000000 + t[2]
local deny, denyWait, tight, tightLeft = 0, 0, 1, math.huge
local nexts = {}
for i = 1, #KEYS do
  local iv, burst = tonumber(ARGV[2*i-1]), tonumber(ARGV[2*i])
  local tat = math.max(tonumber(redis.call('GET', KEYS[i]) or '0'), now)
  local wait = tat + iv - (now + iv * burst)
  if wait > 0 then
    if wait > denyWait then deny, denyWait = i, wait end
  else
    nexts[i] = tat + iv
    local left = math.floor((now + iv * burst - (tat + iv)) / iv)
    if left < tightLeft then tight, tightLeft = i, left end
  end
end
if deny > 0 then return {0, deny, 0, denyWait} end
for i = 1, #KEYS do
  redis.call('SET', KEYS[i], string.format('%.0f', nexts[i]), 'PX', math.ceil((nexts[i] - now) / 1000))
end
return {1, tight, tightLeft, 0}`;

export class RedisLimiter implements Limiter {
  constructor(
    private readonly redis: RedisEval,
    private readonly sha: string,
    private readonly prefix = 'rl:',
  ) {}

  /** `sha1` is injected so that this package has no runtime dependency of its own. */
  static create(redis: RedisEval, sha1: (s: string) => string, prefix?: string) {
    return new RedisLimiter(redis, sha1(GCRA_LUA), prefix);
  }

  async consume(checks: readonly Check[]): Promise<Decision> {
    if (checks.length === 0) throw new RangeError('at least one check is required');
    const args = [...checks.map((c) => `${this.prefix}${c.policy.name}:${c.key}`), ...checks.flatMap((c) => [interval(c.policy), burstOf(c.policy)])];
    let raw: unknown;
    try {
      raw = await this.redis.evalsha(this.sha, checks.length, ...args);
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes('NOSCRIPT')) throw err;
      raw = await this.redis.eval(GCRA_LUA, checks.length, ...args);
    }
    const [ok, index, left, wait] = raw as [number, number, number, number];
    return toDecision(checks[index - 1]!.policy, ok === 1, left, wait, 'redis');
  }
}

/**
 * Uses the shared limiter and falls back to a per-process one when it fails. This is neither fully
 * open (limits still apply per instance) nor closed (a Redis outage does not take the API down).
 * After a failure the primary is skipped for `retryMs`, so an outage does not add latency per request.
 */
export class ResilientLimiter implements Limiter {
  private skipUntil = 0;
  constructor(
    private readonly primary: Limiter,
    private readonly fallback: Limiter,
    private readonly onFallback: (err: unknown) => void = () => {},
    private readonly retryMs = 2_000,
  ) {}
  get degraded() {
    return Date.now() < this.skipUntil;
  }
  async consume(checks: readonly Check[]): Promise<Decision> {
    if (!this.degraded) {
      try {
        return await this.primary.consume(checks);
      } catch (err) {
        this.skipUntil = Date.now() + this.retryMs;
        this.onFallback(err);
      }
    }
    return this.fallback.consume(checks);
  }
}

export * from './baselines.js';
