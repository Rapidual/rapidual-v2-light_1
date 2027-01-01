-- Restores DELETE, TRUNCATE, REFERENCES, and TRIGGER for anon and
-- authenticated. service_role never lost them. public had no grant of its own.

grant delete, truncate, references, trigger on table public.profiles
  to anon, authenticated;
