-- One row per visitor per post per UTC day. Dedupe key only: deleted the next day.
CREATE TABLE seen (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  visitor TEXT NOT NULL,
  ip TEXT NOT NULL,
  ref TEXT NOT NULL,
  country TEXT NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (day, slug, visitor)
) WITHOUT ROWID;
CREATE INDEX seen_ip ON seen (day, ip);

CREATE TABLE views (slug TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;

CREATE TABLE stats (
  day TEXT NOT NULL,
  slug TEXT NOT NULL,
  ref TEXT NOT NULL,
  country TEXT NOT NULL,
  device TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (day, slug, ref, country, device)
) WITHOUT ROWID;

-- Counting in a trigger keeps a view at 1 D1 round trip.
CREATE TRIGGER count_view AFTER INSERT ON seen BEGIN
  INSERT INTO views (slug, n) VALUES (NEW.slug, 1)
    ON CONFLICT (slug) DO UPDATE SET n = n + 1;
  INSERT INTO stats (day, slug, ref, country, device, n)
    VALUES (NEW.day, NEW.slug, NEW.ref, NEW.country, NEW.device, 1)
    ON CONFLICT DO UPDATE SET n = n + 1;
END;
