-- Plantilla de reservas multi-salón · Cloudflare D1 (SQLite).
-- Conventions: ids are TEXT (UUID), instants are INTEGER epoch milliseconds (UTC),
-- local times are TEXT 'HH:MM', JSON is TEXT, booleans are INTEGER 0/1.
-- Every business table carries salon_id; the app always filters by salon on the server.

-- ───────────── Salon (tenant) ─────────────
CREATE TABLE salons (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (slug GLOB '[a-z0-9]*' AND length(slug) BETWEEN 2 AND 40),
  name TEXT NOT NULL,
  domain TEXT UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  currency TEXT NOT NULL DEFAULT 'USD',
  locales TEXT NOT NULL DEFAULT '["en","es"]',
  default_locale TEXT NOT NULL DEFAULT 'en' CHECK (default_locale IN ('en','es')),
  brand TEXT NOT NULL DEFAULT '{}',
  contact TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE salon_settings (
  salon_id TEXT PRIMARY KEY REFERENCES salons(id) ON DELETE CASCADE,
  granularity_min INTEGER NOT NULL DEFAULT 15 CHECK (granularity_min IN (5,10,15,20,30)),
  hold_min INTEGER NOT NULL DEFAULT 5 CHECK (hold_min BETWEEN 1 AND 30),
  cancel_until_hours INTEGER NOT NULL DEFAULT 24 CHECK (cancel_until_hours >= 0),
  book_ahead_days INTEGER NOT NULL DEFAULT 30 CHECK (book_ahead_days BETWEEN 1 AND 365),
  release_rest INTEGER NOT NULL DEFAULT 0,
  max_gap_min INTEGER NOT NULL DEFAULT 0 CHECK (max_gap_min BETWEEN 0 AND 60),
  buffer_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_min BETWEEN 0 AND 60),
  allow_any_staff INTEGER NOT NULL DEFAULT 1,
  notify_channels TEXT NOT NULL DEFAULT '["push","email"]',
  visual_consult INTEGER NOT NULL DEFAULT 0,
  showcase TEXT NOT NULL DEFAULT '{"blocks":["hero","categories","staff","hours","contact"],"texts":{}}'
);

CREATE TABLE opening_hours (
  id INTEGER PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- ISO, 1 = Monday
  opens TEXT NOT NULL,
  closes TEXT NOT NULL CHECK (closes > opens)
);
CREATE INDEX opening_hours_salon ON opening_hours (salon_id, weekday);

CREATE TABLE opening_exceptions (
  id INTEGER PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  day TEXT NOT NULL,           -- 'YYYY-MM-DD' local
  closed INTEGER NOT NULL DEFAULT 1,
  opens TEXT,
  closes TEXT,
  note TEXT,
  UNIQUE (salon_id, day)
);

-- ───────────── People ─────────────
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT,
  locale TEXT CHECK (locale IN ('en','es')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('manager','stylist','client')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (user_id, salon_id, role)
);
CREATE INDEX memberships_salon ON memberships (salon_id, role);

CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#888888',
  commission_pct REAL NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '{}',
  visible INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE (salon_id, user_id)
);

CREATE TABLE staff_hours (
  id INTEGER PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  starts TEXT NOT NULL,
  ends TEXT NOT NULL CHECK (ends > starts)
);
CREATE INDEX staff_hours_staff ON staff_hours (staff_id, weekday);

-- ───────────── Spaces ─────────────
CREATE TABLE resources (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('wash','nails','other')),
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- ───────────── Catalog ─────────────
CREATE TABLE service_categories (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code IN ('hair','barber','nails')),
  names TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  UNIQUE (salon_id, code)
);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES service_categories(id),
  names TEXT NOT NULL,
  descriptions TEXT NOT NULL DEFAULT '{}',
  price_from_cents INTEGER,          -- NULL = price to confirm
  price_to_cents INTEGER,
  price_open INTEGER NOT NULL DEFAULT 0, -- shows "$55+"
  promo TEXT,
  visible INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX services_salon ON services (salon_id, category_id);

CREATE TABLE service_segments (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 480),
  uses_staff INTEGER NOT NULL DEFAULT 1,
  resource_kind TEXT CHECK (resource_kind IN ('wash','nails','other')),
  is_rest INTEGER NOT NULL DEFAULT 0,
  UNIQUE (service_id, position)
);

CREATE TABLE staff_services (
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  duration_adjust_min INTEGER NOT NULL DEFAULT 0 CHECK (duration_adjust_min BETWEEN -60 AND 120),
  PRIMARY KEY (staff_id, service_id)
);

CREATE TABLE style_catalog_items (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  category_code TEXT NOT NULL CHECK (category_code IN ('hair','barber','nails')),
  image_url TEXT NOT NULL,
  names TEXT NOT NULL,
  service_ids TEXT NOT NULL DEFAULT '[]',
  tech TEXT NOT NULL DEFAULT '{}',
  person_permission INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

-- ───────────── Appointments ─────────────
CREATE TABLE appointments (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  client_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  client_name TEXT NOT NULL,
  client_email TEXT,
  client_phone TEXT,
  staff_id TEXT REFERENCES staff(id) ON DELETE SET NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  starts_at INTEGER,            -- NULL while pending_placement
  ends_at INTEGER,
  preferred_day TEXT,
  status TEXT NOT NULL CHECK (status IN
    ('held','confirmed','in_progress','completed','cancelled','expired','pending_placement','no_show')),
  origin TEXT NOT NULL CHECK (origin IN ('web','phone','walk_in')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  hold_expires_at INTEGER,
  hold_token TEXT,
  client_note TEXT,
  internal_note TEXT,
  manager_note TEXT,
  cancel_reason TEXT,
  style_item_id TEXT REFERENCES style_catalog_items(id) ON DELETE SET NULL,
  forced INTEGER NOT NULL DEFAULT 0,
  reminder_sent_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  CHECK ((starts_at IS NULL) = (status = 'pending_placement'))
);
CREATE INDEX appointments_salon_start ON appointments (salon_id, starts_at);
CREATE INDEX appointments_client ON appointments (client_user_id);
CREATE INDEX appointments_status ON appointments (salon_id, status);

CREATE TABLE blocks (
  id TEXT PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  staff_id TEXT REFERENCES staff(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES resources(id) ON DELETE CASCADE,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
  kind TEXT NOT NULL CHECK (kind IN ('break','block','closure')),
  reason TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  CHECK ((staff_id IS NULL) <> (resource_id IS NULL))
);

-- One row per occupied unit (stylist or shared-area unit) per segment.
-- Appointments, holds and blocks all occupy the same way. The anti-clash rule lives here.
CREATE TABLE occupancies (
  id INTEGER PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  appointment_id TEXT REFERENCES appointments(id) ON DELETE CASCADE,
  block_id TEXT REFERENCES blocks(id) ON DELETE CASCADE,
  staff_id TEXT REFERENCES staff(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES resources(id) ON DELETE CASCADE,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
  active INTEGER NOT NULL DEFAULT 1,
  CHECK ((staff_id IS NULL) <> (resource_id IS NULL)),
  CHECK ((appointment_id IS NULL) <> (block_id IS NULL))
);
CREATE INDEX occ_staff ON occupancies (staff_id, start_ms) WHERE active = 1;
CREATE INDEX occ_resource ON occupancies (resource_id, start_ms) WHERE active = 1;
CREATE INDEX occ_salon ON occupancies (salon_id, start_ms) WHERE active = 1;
CREATE INDEX occ_appt ON occupancies (appointment_id);

-- D1 runs writes one at a time, so these checks cannot race. A clash aborts the whole batch.
CREATE TRIGGER occ_no_overlap_insert BEFORE INSERT ON occupancies WHEN NEW.active = 1
BEGIN
  SELECT RAISE(ABORT, 'CLASH') WHERE EXISTS (
    SELECT 1 FROM occupancies o
    WHERE o.active = 1 AND o.start_ms < NEW.end_ms AND NEW.start_ms < o.end_ms
      AND ((NEW.staff_id IS NOT NULL AND o.staff_id = NEW.staff_id)
        OR (NEW.resource_id IS NOT NULL AND o.resource_id = NEW.resource_id)));
END;

CREATE TRIGGER occ_no_overlap_update BEFORE UPDATE OF start_ms, end_ms, active, staff_id, resource_id ON occupancies
WHEN NEW.active = 1
BEGIN
  SELECT RAISE(ABORT, 'CLASH') WHERE EXISTS (
    SELECT 1 FROM occupancies o
    WHERE o.id <> NEW.id AND o.active = 1 AND o.start_ms < NEW.end_ms AND NEW.start_ms < o.end_ms
      AND ((NEW.staff_id IS NOT NULL AND o.staff_id = NEW.staff_id)
        OR (NEW.resource_id IS NOT NULL AND o.resource_id = NEW.resource_id)));
END;

-- Only held, confirmed and in_progress take up the agenda.
CREATE TRIGGER appointments_sync_occupancy AFTER UPDATE OF status ON appointments
WHEN NEW.status IS NOT OLD.status
BEGIN
  UPDATE occupancies SET active = (NEW.status IN ('held','confirmed','in_progress'))
   WHERE appointment_id = NEW.id;
  UPDATE appointments SET updated_at = unixepoch() * 1000 WHERE id = NEW.id;
END;

-- ───────────── Notifications, audit, auth ─────────────
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('push','email')),
  template TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','skipped')),
  error TEXT,
  sent_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  before TEXT,
  after TEXT,
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX audit_salon ON audit_log (salon_id, created_at DESC);

CREATE TABLE consents (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  salon_id TEXT NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text_version TEXT NOT NULL,
  accepted_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE auth_codes (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX auth_codes_email ON auth_codes (email, created_at DESC);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
