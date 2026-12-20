-- ShopKart Support Console schema (SQLite)

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('AGENT', 'SUPERVISOR', 'VIEWER')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  name  TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT
);

CREATE TABLE IF NOT EXISTS products (
  sku        TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  unit_price REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number   TEXT UNIQUE,
  customer_id    INTEGER NOT NULL REFERENCES customers(id),
  status         TEXT NOT NULL CHECK (status IN ('PLACED','PACKED','SHIPPED','DELIVERED','CANCELLED','PARTIALLY_REFUNDED','REFUNDED')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CARD','UPI','WALLET','COD')),
  payment_status TEXT NOT NULL,
  payment_ref    TEXT,
  order_total    REAL NOT NULL,
  placed_at      TEXT NOT NULL,
  delivered_at   TEXT,
  cancelled_at   TEXT,
  cancel_reason  TEXT,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sku          TEXT NOT NULL,
  product_name TEXT NOT NULL,
  quantity     INTEGER NOT NULL,
  unit_price   REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS refunds (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  refund_number   TEXT UNIQUE,
  order_id        INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type            TEXT NOT NULL CHECK (type IN ('CANCELLATION','PARTIAL','FULL')),
  amount          REAL NOT NULL,
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL','PENDING','PROCESSED','FAILED','REJECTED')),
  idempotency_key TEXT UNIQUE,
  requested_by    TEXT NOT NULL,
  approved_by     TEXT,
  decision_note   TEXT,
  failure_reason  TEXT,
  created_at      TEXT NOT NULL,
  queued_at       TEXT,
  processed_at    TEXT
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  changed_by  TEXT NOT NULL,
  note        TEXT,
  changed_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  details    TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status);
CREATE INDEX IF NOT EXISTS idx_history_order ON order_status_history(order_id);
