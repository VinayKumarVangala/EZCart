-- One database, one schema per owning service. Services never query another service's schema.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

CREATE SCHEMA platform;
CREATE SCHEMA identity;
CREATE SCHEMA catalogue;
CREATE SCHEMA orders;
CREATE SCHEMA delivery;
CREATE SCHEMA promotion;

-- platform ---------------------------------------------------------------------------------------
CREATE TABLE platform.outbox (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id       uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  type           text NOT NULL,
  payload        jsonb NOT NULL,
  correlation_id text,
  traceparent    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz
);
CREATE INDEX outbox_pending ON platform.outbox (id) WHERE published_at IS NULL;
CREATE INDEX outbox_published ON platform.outbox (published_at) WHERE published_at IS NOT NULL;

CREATE TABLE platform.processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
CREATE INDEX processed_events_age ON platform.processed_events (processed_at);

CREATE TABLE platform.audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  actor_id       uuid,
  action         text NOT NULL,
  entity_id      text,
  detail         jsonb NOT NULL DEFAULT '{}',
  correlation_id text
);

-- identity ---------------------------------------------------------------------------------------
CREATE TABLE identity.users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('customer', 'merchant', 'partner', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email ON identity.users (lower(email));

CREATE TABLE identity.sessions (
  token_hash bytea PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES identity.users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON identity.sessions (user_id);
CREATE INDEX sessions_expiry ON identity.sessions (expires_at);

-- catalogue --------------------------------------------------------------------------------------
CREATE TABLE catalogue.merchants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL UNIQUE,
  name          text NOT NULL,
  area          text NOT NULL,
  lat           double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng           double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  geog          geography(Point, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography) STORED,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX merchants_geog ON catalogue.merchants USING gist (geog) WHERE status = 'active';

-- Canonical products. Merchants sell them through offers.
CREATE TABLE catalogue.products (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint text NOT NULL UNIQUE,
  name        text NOT NULL,
  brand       text NOT NULL,
  category    text NOT NULL,
  search_ref  integer UNIQUE,           -- SearchSmart product id, when SearchSmart indexes it
  created_at  timestamptz NOT NULL DEFAULT now(),
  search      tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', name), 'A') || setweight(to_tsvector('simple', brand), 'A') ||
    setweight(to_tsvector('english', name || ' ' || category), 'B')) STORED
);
CREATE INDEX products_search ON catalogue.products USING gin (search);
CREATE INDEX products_name_trgm ON catalogue.products USING gin (lower(name) gin_trgm_ops);
CREATE INDEX products_category ON catalogue.products (category, name);

CREATE TABLE catalogue.offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES catalogue.merchants,
  product_id  uuid NOT NULL REFERENCES catalogue.products,
  price_paise integer NOT NULL CHECK (price_paise > 0),
  stock       integer NOT NULL CHECK (stock >= 0),
  active      boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, product_id)
);
CREATE INDEX offers_product ON catalogue.offers (product_id) INCLUDE (merchant_id, price_paise, stock) WHERE active;

CREATE TABLE catalogue.ingestions (
  merchant_id     uuid NOT NULL REFERENCES catalogue.merchants,
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  result          jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (merchant_id, idempotency_key)
);

-- orders -----------------------------------------------------------------------------------------
CREATE TABLE orders.orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number          bigint GENERATED ALWAYS AS IDENTITY (START WITH 10001) UNIQUE,
  customer_id     uuid NOT NULL,
  merchant_id     uuid NOT NULL,
  merchant_name   text NOT NULL,
  status          text NOT NULL DEFAULT 'placed'
                  CHECK (status IN ('placed', 'accepted', 'picked_up', 'delivered', 'cancelled')),
  total_paise     bigint NOT NULL CHECK (total_paise > 0),
  address         text NOT NULL,
  lat             double precision NOT NULL,
  lng             double precision NOT NULL,
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
CREATE INDEX orders_customer ON orders.orders (customer_id, number DESC);
CREATE INDEX orders_merchant ON orders.orders (merchant_id, number DESC);

CREATE TABLE orders.items (
  order_id         uuid NOT NULL REFERENCES orders.orders ON DELETE CASCADE,
  offer_id         uuid NOT NULL,
  product_id       uuid NOT NULL,
  name             text NOT NULL,
  unit_price_paise integer NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, offer_id)
);

CREATE TABLE orders.history (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders.orders ON DELETE CASCADE,
  status   text NOT NULL,
  note     text,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX history_order ON orders.history (order_id, id);

-- delivery ---------------------------------------------------------------------------------------
CREATE TABLE delivery.partners (
  user_id            uuid PRIMARY KEY,
  name               text NOT NULL,
  lat                double precision NOT NULL,
  lng                double precision NOT NULL,
  available          boolean NOT NULL DEFAULT false,
  active_delivery_id uuid UNIQUE,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX partners_free ON delivery.partners (user_id) WHERE available AND active_delivery_id IS NULL;

CREATE TABLE delivery.deliveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL UNIQUE,
  order_number bigint NOT NULL,
  merchant_id  uuid NOT NULL,
  pickup_name  text NOT NULL,
  pickup_lat   double precision NOT NULL,
  pickup_lng   double precision NOT NULL,
  drop_address text NOT NULL,
  drop_lat     double precision NOT NULL,
  drop_lng     double precision NOT NULL,
  partner_id   uuid REFERENCES delivery.partners,
  distance_m   integer,
  ready        boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'searching'
               CHECK (status IN ('searching', 'assigned', 'picked_up', 'delivered', 'cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('assigned', 'picked_up', 'delivered') OR partner_id IS NOT NULL)
);
CREATE INDEX deliveries_searching ON delivery.deliveries (created_at) WHERE status = 'searching';
CREATE INDEX deliveries_partner ON delivery.deliveries (partner_id, created_at DESC);

-- promotion --------------------------------------------------------------------------------------
CREATE TABLE promotion.campaigns (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id          uuid NOT NULL,
  merchant_name        text NOT NULL,
  product_id           uuid NOT NULL,
  product_name         text NOT NULL,
  category             text NOT NULL,
  cost_paise           bigint NOT NULL CHECK (cost_paise > 0),           -- charged per allocation run
  expected_value_paise bigint NOT NULL CHECK (expected_value_paise > 0), -- reviewed by an administrator
  budget_paise         bigint NOT NULL CHECK (budget_paise >= cost_paise),
  spent_paise          bigint NOT NULL DEFAULT 0,
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'rejected', 'paused')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (spent_paise <= budget_paise)
);
CREATE INDEX campaigns_merchant ON promotion.campaigns (merchant_id, created_at DESC);
CREATE INDEX campaigns_live ON promotion.campaigns (ends_at) WHERE status = 'active';

CREATE TABLE promotion.allocations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key   text NOT NULL UNIQUE,
  budget_paise      bigint NOT NULL,
  slots             integer NOT NULL,
  candidates        integer NOT NULL,
  algorithm         text NOT NULL,
  optimal           boolean NOT NULL,
  total_cost_paise  bigint NOT NULL,
  total_value_paise bigint NOT NULL,
  upper_bound_paise bigint NOT NULL,
  created_by        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL
);
CREATE INDEX allocations_latest ON promotion.allocations (created_at DESC);

CREATE TABLE promotion.allocation_items (
  allocation_id uuid NOT NULL REFERENCES promotion.allocations ON DELETE CASCADE,
  campaign_id   uuid NOT NULL REFERENCES promotion.campaigns,
  position      integer NOT NULL,
  cost_paise    bigint NOT NULL,
  PRIMARY KEY (allocation_id, campaign_id)
);
