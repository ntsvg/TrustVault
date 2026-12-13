-- Prisma's PostgreSQL driver adapter reads "timestamptz" values by discarding the
-- time zone offset PostgreSQL sends, which is only correct when the session runs in
-- UTC. In any other zone every timestamp read back is shifted by the zone's offset,
-- which would silently stretch or shrink session lifetimes.
-- So the database default is pinned to UTC for all new connections.
-- (The server also refuses to start if its connection is not in UTC.)
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
END;
$$;
