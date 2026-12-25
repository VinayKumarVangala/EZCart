import { randomUUID } from 'node:crypto';
import {
  Catch,
  HttpException,
  Inject,
  Injectable,
  SetMetadata,
  createParamDecorator,
  type ArgumentsHost,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Actor, Role } from '@ezcart/contracts';
import type { Check, Policy } from '@ezcart/api-rate-manager';
import { AppError, diagnostics, forbidden, invalid, logger, metrics, requestContext } from '@ezcart/shared';
import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { CONTAINER, type Container } from './container.js';

export const SESSION_COOKIE = 'ezcart_session';
export type ApiRequest = Request & { actor: Actor | null };

const minute = 60_000;
/** Gateway-owned policies. ApiRateManager only evaluates them. */
export const POLICIES = {
  ip: { name: 'ip', limit: 600, periodMs: minute, burst: 120 },
  search: { name: 'search', limit: 240, periodMs: minute, burst: 40 },
  auth: { name: 'auth', limit: 10, periodMs: minute, burst: 10 },
  write: { name: 'write', limit: 60, periodMs: minute, burst: 20 },
  diagnostics: { name: 'diagnostics', limit: 60, periodMs: minute, burst: 20 },
} satisfies Record<string, Policy>;

export const Limit = (policy: keyof typeof POLICIES) => SetMetadata('limit', policy);
/** Routes are public unless they carry @Roles(). An empty list means any signed-in user. */
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<ApiRequest>().actor);

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  // PostgreSQL text cannot hold NUL, so refuse it here for every input rather than failing in a query.
  if (JSON.stringify(value)?.includes('\\u0000')) throw invalid('Input contains an unsupported character');
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  throw invalid(
    'Please check the highlighted fields',
    r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/** One guard, so no route can miss a step: CSRF, session, rate limits, then role. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(CONTAINER) private readonly c: Container,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<ApiRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const targets = [ctx.getHandler(), ctx.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>('roles', targets);
    const policy = this.reflector.getAllAndOverride<keyof typeof POLICIES | undefined>('limit', targets);
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

    if (mutating) {
      // Browsers cannot send this header cross-site without a CORS preflight, which is never granted.
      const origin = req.get('origin');
      if (req.get('x-ezcart-csrf') !== '1' || (origin !== undefined && origin !== this.c.config.WEB_ORIGIN))
        throw new AppError(403, 'csrf', 'Request origin could not be verified');
    }

    // Limit by address before any database work, so a flood is refused cheaply.
    const ip = req.ip ?? 'unknown';
    const checks: Check[] = [{ key: ip, policy: POLICIES.ip }];
    if (policy) checks.push({ key: ip, policy: POLICIES[policy] });
    await this.limit(res, checks);

    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[SESSION_COOKIE];
    req.actor = token ? await this.c.identity.resolveSession(token) : null;
    if (roles) {
      if (!req.actor) throw new AppError(401, 'unauthenticated', 'Please sign in');
      if (roles.length > 0 && !roles.includes(req.actor.role)) throw forbidden();
    }
    if (mutating && req.actor) await this.limit(res, [{ key: req.actor.id, policy: POLICIES.write }]);
    return true;
  }

  private async limit(res: Response, checks: Check[]): Promise<void> {
    const t = performance.now();
    const d = await this.c.limiter.consume(checks);
    diagnostics.record('ApiRateManager', {
      algorithm: `gcra-${d.source}`,
      ms: performance.now() - t,
      workload: checks.length,
      detail: { allowed: d.allowed, policy: d.policy, remaining: d.remaining },
    });
    res.setHeader('RateLimit-Limit', d.limit);
    res.setHeader('RateLimit-Remaining', d.remaining);
    if (d.allowed) return;
    metrics.rateLimited.inc({ policy: d.policy });
    const seconds = Math.max(1, Math.ceil(d.retryAfterMs / 1000));
    res.setHeader('Retry-After', seconds);
    throw new AppError(429, 'rate_limited', `Too many requests. Try again in ${seconds}s`);
  }
}

const httpStatus = (err: unknown): number => {
  const status = err instanceof HttpException ? err.getStatus() : (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : 500;
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const correlationId = requestContext.getStore()?.correlationId;
    let e: AppError;
    if (err instanceof AppError) e = err;
    else if (httpStatus(err) === 404) e = new AppError(404, 'not_found', 'Not found');
    else if (httpStatus(err) < 500)
      e = new AppError(httpStatus(err), 'bad_request', 'The request could not be read'); // body parser
    else {
      logger.error({ err }, 'unhandled error');
      e = new AppError(500, 'internal', 'Something went wrong on our side');
    }
    if (res.headersSent) return;
    if (e.status === 503) res.setHeader('Retry-After', 5);
    res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.details === undefined ? {} : { details: e.details }), correlationId } });
  }
}

/** Correlation id, access log and latency histogram. Query strings are not logged: they hold locations. */
export function requestMiddleware(req: Request, res: Response, next: NextFunction): void {
  const given = req.get('x-correlation-id');
  const correlationId = given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
  res.setHeader('x-correlation-id', correlationId);
  const t = performance.now();
  requestContext.run({ correlationId }, () => {
    res.on('finish', () => {
      const ms = performance.now() - t;
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unmatched';
      metrics.http.observe({ method: req.method, route, status: res.statusCode }, ms / 1000);
      logger[res.statusCode >= 500 ? 'error' : 'debug'](
        { correlationId, method: req.method, route, status: res.statusCode, ms: Math.round(ms * 10) / 10 },
        'request',
      );
    });
    next();
  });
}
