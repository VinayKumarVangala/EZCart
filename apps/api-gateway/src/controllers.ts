import { hostname } from 'node:os';
import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import {
  AllocateInput,
  CampaignInput,
  CampaignReview,
  CompareInput,
  DeliveryUpdate,
  IdempotencyKey,
  IngestInput,
  LocationInput,
  LoginInput,
  MerchantProfileInput,
  MerchantReview,
  OfferPatch,
  OrderDecision,
  PartnerInput,
  PlaceOrderInput,
  RegisterInput,
  SearchInput,
  SuggestInput,
  Uuid,
  type Actor,
} from '@ezcart/contracts';
import { SESSION_DAYS } from '@ezcart/identity-service';
import { AppError, diagnostics, forbidden } from '@ezcart/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { compare } from './compare.js';
import { CONTAINER, type Container } from './container.js';
import { CurrentActor, Limit, Roles, SESSION_COOKIE, parse } from './http.js';

const Page = z.coerce.number().int().min(1).max(500).default(1);
const id = (v: unknown) => parse(Uuid, v);
const key = (v: unknown) => {
  if (v === undefined) throw new AppError(400, 'idempotency_key_required', 'An Idempotency-Key header is required');
  return parse(IdempotencyKey, v);
};

abstract class Base {
  constructor(@Inject(CONTAINER) protected readonly c: Container) {}
}

@Controller('v1/auth')
export class AuthController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Post('register')
  @Limit('auth')
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const user = await this.c.identity.register(parse(RegisterInput, body));
    return this.start(user, res);
  }

  @Post('login')
  @HttpCode(200)
  @Limit('auth')
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(LoginInput, body);
    return this.start(await this.c.identity.login(email, password), res);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = (req.cookies as Record<string, string | undefined>)[SESSION_COOKIE];
    if (token) await this.c.identity.endSession(token);
    res.clearCookie(SESSION_COOKIE, this.cookie());
  }

  @Get('me')
  me(@CurrentActor() actor: Actor | null) {
    return this.view(actor);
  }

  private async start(user: Actor, res: Response) {
    res.cookie(SESSION_COOKIE, await this.c.identity.createSession(user.id), { ...this.cookie(), maxAge: SESSION_DAYS * 86_400_000 });
    return this.view(user);
  }
  private cookie() {
    return { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: this.c.config.WEB_ORIGIN.startsWith('https:') };
  }
  private view(user: Actor | null) {
    return { user, devPanel: user?.role === 'admin' && this.c.config.DEV_PANEL_ENABLED };
  }
}

@Controller('v1')
export class DiscoveryController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get('home')
  @Limit('search')
  home(@Query() q: unknown) {
    return this.c.discovery.home(parse(LocationInput, q));
  }
  @Get('suggest')
  @Limit('search')
  suggest(@Query() q: unknown, @CurrentActor() actor: Actor | null) {
    return this.c.discovery.suggest(parse(SuggestInput, q).q, actor);
  }
  @Get('search')
  @Limit('search')
  search(@Query() q: unknown, @CurrentActor() actor: Actor | null) {
    return this.c.discovery.search(parse(SearchInput, q), actor);
  }
  @Get('products/:id')
  @Limit('search')
  product(@Param('id') pid: string, @Query() q: unknown) {
    return this.c.discovery.product(id(pid), parse(LocationInput, q));
  }
  @Post('products/:id/viewed')
  @HttpCode(204)
  @Roles()
  async viewed(@Param('id') pid: string, @CurrentActor() actor: Actor) {
    await this.c.discovery.recordSelection(actor, id(pid));
  }
}

@Controller('v1/orders')
@Roles('customer')
export class OrderController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Post()
  async place(
    @Body() body: unknown,
    @Headers('idempotency-key') k: string | undefined,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
  ) {
    const order = await this.c.orders.place(actor, parse(PlaceOrderInput, body), key(k));
    if (order.replayed) res.status(200);
    return order;
  }
  @Get()
  async list(@CurrentActor() actor: Actor, @Query('page') page?: string) {
    return { orders: await this.c.orders.listForCustomer(actor.id, parse(Page, page)) };
  }
  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') oid: string) {
    return this.c.orders.get(actor.id, id(oid));
  }
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentActor() actor: Actor, @Param('id') oid: string) {
    return this.c.orders.cancelByCustomer(actor, id(oid));
  }
}

/** Every route resolves the store from the session, so one merchant can never address another's data. */
@Controller('v1/merchant')
@Roles('merchant')
export class MerchantController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get('store')
  async store(@CurrentActor() a: Actor) {
    return { store: await this.c.catalogue.merchantOf(a.id) };
  }
  @Put('store')
  async save(@CurrentActor() a: Actor, @Body() body: unknown) {
    return { store: await this.c.catalogue.saveMerchant(a.id, parse(MerchantProfileInput, body)) };
  }
  @Get('offers')
  async offers(@CurrentActor() a: Actor, @Query('q') q?: string, @Query('page') page?: string) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return { offers: await this.c.catalogue.merchantOffers(m.id, parse(z.string().trim().max(80).default(''), q), parse(Page, page)) };
  }
  @Patch('offers/:id')
  async patch(@CurrentActor() a: Actor, @Param('id') oid: string, @Body() body: unknown) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return this.c.catalogue.updateOffer(m.id, id(oid), parse(OfferPatch, body));
  }
  @Post('catalogue')
  @HttpCode(200)
  async ingest(@CurrentActor() a: Actor, @Body() body: unknown, @Headers('idempotency-key') k: string | undefined) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return this.c.catalogue.ingest(m, parse(IngestInput, body).items, key(k));
  }
  @Get('orders')
  async orders(@CurrentActor() a: Actor, @Query('page') page?: string) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return { orders: await this.c.orders.listForMerchant(m.id, parse(Page, page)) };
  }
  @Post('orders/:id/decision')
  @HttpCode(200)
  async decide(@CurrentActor() a: Actor, @Param('id') oid: string, @Body() body: unknown) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return this.c.orders.decide(a, m.id, id(oid), parse(OrderDecision, body).action);
  }
  @Get('campaigns')
  async campaigns(@CurrentActor() a: Actor) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    return { campaigns: await this.c.promotions.listForMerchant(m.id) };
  }
  @Post('campaigns')
  async create(@CurrentActor() a: Actor, @Body() body: unknown) {
    const m = await this.c.catalogue.requireMerchant(a.id);
    if (m.status !== 'active') throw forbidden('Your store must be approved before it can advertise');
    const input = parse(CampaignInput, body);
    return this.c.promotions.create(m, await this.c.catalogue.offerForMerchant(m.id, input.offerId), input);
  }
}

@Controller('v1/delivery')
@Roles('partner')
export class DeliveryController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get()
  dashboard(@CurrentActor() a: Actor) {
    return this.c.delivery.dashboard(a.id);
  }
  @Put('availability')
  set(@CurrentActor() a: Actor, @Body() body: unknown) {
    return this.c.delivery.setPartner(a, parse(PartnerInput, body));
  }
  @Post(':id/status')
  @HttpCode(200)
  advance(@CurrentActor() a: Actor, @Param('id') did: string, @Body() body: unknown) {
    return this.c.delivery.advance(a.id, id(did), parse(DeliveryUpdate, body).status);
  }
}

@Controller('v1/admin')
@Roles('admin')
export class AdminController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get('overview')
  async overview() {
    const [orders, delivery, merchants, campaigns, allocation] = await Promise.all([
      this.c.orders.stats(),
      this.c.delivery.stats(),
      this.c.catalogue.listMerchants(),
      this.c.promotions.listAll(),
      this.c.promotions.latest(),
    ]);
    return { orders, delivery, merchants, campaigns, allocation };
  }
  @Post('merchants/:id/review')
  @HttpCode(200)
  merchant(@CurrentActor() a: Actor, @Param('id') mid: string, @Body() body: unknown) {
    return this.c.catalogue.reviewMerchant(a.id, id(mid), parse(MerchantReview, body).status);
  }
  @Post('campaigns/:id/review')
  @HttpCode(200)
  campaign(@CurrentActor() a: Actor, @Param('id') cid: string, @Body() body: unknown) {
    return this.c.promotions.review(a.id, id(cid), parse(CampaignReview, body).status);
  }
  @Post('allocations')
  @HttpCode(200)
  allocate(@CurrentActor() a: Actor, @Body() body: unknown, @Headers('idempotency-key') k: string | undefined) {
    return this.c.promotions.allocate(a.id, parse(AllocateInput, body), key(k));
  }
}

/** Diagnostics are for administrators, and only where DEV_PANEL_ENABLED is set. */
@Controller('v1/dev')
@Roles('admin')
@Limit('diagnostics')
export class DevController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get('diagnostics')
  read() {
    this.assertEnabled();
    const m = process.memoryUsage();
    const { hits, misses } = this.c.discovery.productCacheStats;
    return {
      components: diagnostics.summary(),
      process: { instance: hostname(), heapUsedMb: m.heapUsed / 1048576, rssMb: m.rss / 1048576, uptimeSeconds: process.uptime() },
      productCache: { policy: 'sieve', hits, misses, hitRate: hits + misses === 0 ? null : hits / (hits + misses) },
      duplicateScreen: this.c.catalogue.screenStats(),
      dependencies: {
        searchsmart: this.c.smart.breaker.state,
        redis: this.c.redis.status,
        rateLimiter: this.c.limiter.degraded ? 'local fallback' : 'shared',
        databaseConnections: this.c.db.pool.totalCount,
        databaseWaiting: this.c.db.pool.waitingCount,
      },
    };
  }
  @Post('compare')
  @HttpCode(200)
  compare(@Body() body: unknown) {
    this.assertEnabled();
    return compare(this.c, parse(CompareInput, body).component);
  }
  private assertEnabled() {
    if (!this.c.config.DEV_PANEL_ENABLED) throw new AppError(404, 'not_found', 'Not found');
  }
}

@Controller('health')
export class HealthController extends Base {
  constructor(@Inject(CONTAINER) c: Container) {
    super(c);
  }

  @Get('live')
  live() {
    return { status: 'ok' };
  }
  /** Only the database is required. Everything else has a fallback, so it must not fail readiness. */
  @Get('ready')
  async ready() {
    await this.c.db.query('SELECT 1').catch(() => {
      throw new AppError(503, 'not_ready', 'Database unavailable');
    });
    return { status: 'ready' };
  }
}
