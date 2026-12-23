#!/usr/bin/env python3
"""Apply 0013-0018, roll back 0017 then 0016 then 0015, and compare schemas.

0018 is rolled back first, using the rollback that ships with that migration,
so the catalog can match the pre-0015 dump. The three rollbacks in this PR
then run in reverse order. Re-applying 0015-0018 must match the post dump.

The migration files are not added to this branch. 0013, 0014, 0016, 0017, and
0018 are read from the commits that own them. DATABASE_URL is not printed.
Scratch database: rollback_roundtrip.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse, urlunparse

ROOT = Path(__file__).resolve().parent.parent
SCRATCH = "rollback_roundtrip"
# Blobs that are identical on the open PRs that own these files.
PINNED = {
    13: ("a55ae235705183748ba654ef7dbacde354a601e7", "supabase/migrations/0013_stripe_charge_rejects.sql"),
    14: ("c0fca9171135638063a157653e5dcec696a7f5f0", "supabase/migrations/0014_cart_checkout_attempt.sql"),
    16: ("a55ae235705183748ba654ef7dbacde354a601e7", "supabase/migrations/0016_laundry_payment_ledger.sql"),
    17: ("5458730d6fe9e25c6353bf5802503e7e59fe6bd7", "supabase/migrations/0017_push_outbox.sql"),
    18: ("1d1b44806d67ee8f6abdef242a7d76850add0567", "supabase/migrations/0018_sweep_abandoned_carts.sql"),
}
ROLLBACK_0018 = (
    "1d1b44806d67ee8f6abdef242a7d76850add0567",
    "supabase/rollbacks/0018_sweep_abandoned_carts.sql",
)

SNAPSHOT = r"""
select kind || ' ' || identity || E'\n' || body
from (
  select 'relation' as kind,
         n.nspname || '.' || c.relname || ' ' || c.relkind::text as identity,
         '' as body
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private')
    and c.relkind in ('r', 'v', 'm', 'p')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  union all
  select 'column',
         n.nspname || '.' || c.relname || '.' || a.attname,
         pg_catalog.format_type(a.atttypid, a.atttypmod)
           || ' null=' || case when a.attnotnull then 'no' else 'yes' end
           || ' default=' || coalesce(pg_get_expr(ad.adbin, ad.adrelid), '')
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
  where n.nspname in ('public', 'private')
    and a.attnum > 0 and not a.attisdropped
    and c.relkind in ('r', 'v', 'm', 'p')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  union all
  select 'index', schemaname || '.' || indexname, indexdef
  from pg_indexes
  where schemaname in ('public', 'private')
  union all
  select 'constraint',
         n.nspname || '.' || r.relname || '.' || con.conname,
         pg_get_constraintdef(con.oid)
  from pg_constraint con
  join pg_class r on r.oid = con.conrelid
  join pg_namespace n on n.oid = r.relnamespace
  where n.nspname in ('public', 'private')
  union all
  select 'function',
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         pg_get_functiondef(p.oid)
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'trigger',
         n.nspname || '.' || c.relname || '.' || t.tgname,
         pg_get_triggerdef(t.oid)
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and not t.tgisinternal
  union all
  select 'comment',
         coalesce(n.nspname || '.' || c.relname, '') || ' ' || coalesce(d.description, ''),
         coalesce(a.attname, '')
  from pg_description d
  join pg_class c on c.oid = d.objoid
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_attribute a on a.attrelid = c.oid and a.attnum = d.objsubid
  where n.nspname in ('public', 'private') and d.objsubid >= 0
  union all
  -- Security state. A function that a rollback recreates starts out executable
  -- by PUBLIC, and a recreated table starts out with RLS off.
  select 'relation security',
         n.nspname || '.' || c.relname,
         'rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity
           || ' options=' || coalesce(array_to_string(c.reloptions, ','), '')
           || ' owner=' || pg_get_userbyid(c.relowner)
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private')
    and c.relkind in ('r', 'v', 'm', 'p')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  union all
  select 'relation grant',
         n.nspname || '.' || c.relname || ' ' || case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end,
         string_agg(x.privilege_type, ',' order by x.privilege_type)
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
  where n.nspname in ('public', 'private')
    and c.relkind in ('r', 'v', 'm', 'p')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  group by n.nspname, c.relname, x.grantee
  union all
  select 'column grant',
         n.nspname || '.' || c.relname || '.' || a.attname || ' ' || case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end,
         string_agg(x.privilege_type, ',' order by x.privilege_type)
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(a.attacl) x
  where n.nspname in ('public', 'private') and a.attnum > 0 and not a.attisdropped
  group by n.nspname, c.relname, a.attname, x.grantee
  union all
  select 'function grant',
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
           || case when x.grantee = 0 then 'public' else pg_get_userbyid(x.grantee) end,
         x.privilege_type
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'function comment',
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         obj_description(p.oid, 'pg_proc')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and obj_description(p.oid, 'pg_proc') is not null
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  union all
  select 'policy',
         schemaname || '.' || tablename || '.' || policyname,
         permissive || ' ' || cmd || ' ' || array_to_string(roles, ',')
           || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '')
  from pg_policies
  where schemaname in ('public', 'private', 'storage', 'realtime')
  union all
  select 'cron', jobname, schedule || ' ' || command from cron.job
) s
order by 1;
"""


def _redact(text: str, url: str) -> str:
    text = text.replace(url, "[DATABASE_URL]")
    parts = urlparse(url)
    if parts.password:
        text = text.replace(parts.password, "[redacted]")
    if parts.username:
        text = text.replace(parts.username, "[user]")
    database = parts.path.lstrip("/")
    if database:
        text = text.replace(database, "[database]")
    return text


def _psql(url: str, sql: str | None = None, path: Path | None = None, tuples_only: bool = False) -> subprocess.CompletedProcess[str]:
    cmd = ["psql", url, "-X", "-v", "ON_ERROR_STOP=1", "-q"]
    if tuples_only:
        cmd.append("-At")
    if path is not None:
        cmd.extend(["-f", str(path)])
        proc = subprocess.run(cmd, capture_output=True, text=True)
    else:
        cmd.extend(["-f", "-"])
        proc = subprocess.run(cmd, input=sql, capture_output=True, text=True)
    return proc


def _die(proc: subprocess.CompletedProcess[str], url: str, label: str) -> None:
    err = _redact(proc.stderr or proc.stdout, url)
    lines = [line for line in err.splitlines() if line.strip() and not line.strip().startswith("^")]
    chosen = [line for line in lines if "ERROR:" in line or line.startswith("refuse:")]
    show = chosen or lines[-8:]
    print("\n".join(show) if show else label, file=sys.stderr)
    sys.exit(proc.returncode or 1)


def _swap(url: str, name: str) -> str:
    return urlunparse(urlparse(url)._replace(path="/" + name))


def _git_show(commit: str, path: str) -> str:
    proc = subprocess.run(["git", "show", f"{commit}:{path}"], cwd=ROOT, capture_output=True)
    if proc.returncode != 0:
        subprocess.run(["git", "fetch", "--depth=1", "origin", commit], cwd=ROOT, check=False)
        proc = subprocess.run(["git", "show", f"{commit}:{path}"], cwd=ROOT, capture_output=True)
    if proc.returncode != 0:
        print(f"refuse: cannot read {path} at {commit[:12]}", file=sys.stderr)
        sys.exit(1)
    return proc.stdout.decode()


def _snapshot(url: str) -> str:
    cmd = ["psql", url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"]
    proc = subprocess.run(cmd, input=SNAPSHOT, capture_output=True, text=True)
    if proc.returncode != 0:
        _die(proc, url, "schema snapshot failed")
    return proc.stdout


def _apply_file(url: str, path: Path) -> None:
    proc = _psql(url, path=path)
    if proc.returncode != 0:
        _die(proc, url, f"failed to apply {path.name}")


def _rollback(url: str, version: str, force: bool = False, previous_edge: bool = False) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = url
    cmd = [sys.executable, str(ROOT / "scripts" / "rollback-migration.py"), version]
    if previous_edge:
        cmd.append("--previous-edge-deployed")
    if force:
        cmd.append("--force-data-loss")
    return subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)


def _prepare_database(admin: str) -> str:
    _psql(admin, f"drop database if exists {SCRATCH} with (force)")
    created = _psql(admin, f"create database {SCRATCH}")
    if created.returncode != 0:
        _die(created, admin, "could not create scratch database")
    url = _swap(admin, SCRATCH)
    tables = _dump_tables(admin)
    restored = _psql(url, tables)
    if restored.returncode != 0:
        _die(restored, url, "could not install auth and storage")
    ready = _psql(
        url,
        # The hosted defaults. Without them a function a rollback recreates
        # would not pick up the client-role grants it picks up on hosted.
        "alter default privileges in schema public grant all on tables to anon, authenticated, service_role; "
        "alter default privileges in schema public grant all on functions to anon, authenticated, service_role; "
        "alter default privileges in schema public grant all on sequences to anon, authenticated, service_role; "
        "create schema if not exists extensions; "
        "create extension if not exists pgcrypto with schema extensions; "
        "create extension if not exists supabase_vault; "
        "create schema if not exists storage; "
        "create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false); "
        "create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text); "
        "alter table storage.buckets enable row level security; "
        "alter table storage.objects enable row level security; "
        "create schema if not exists realtime; "
        "create table if not exists realtime.messages (id bigint, extension text, topic text, payload jsonb, event text, private boolean); "
        "alter table realtime.messages enable row level security; "
        "create or replace function realtime.topic() returns text language sql stable as $$ select null::text $$; "
        "create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; "
        "create or replace function auth.role() returns text language sql stable as $$ select ''::text $$; "
        "create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$; "
        "do $$ begin create publication supabase_realtime; exception when duplicate_object then null; end $$; "
        "do $$ begin "
        "if exists (select 1 from pg_roles where rolname = 'supabase_realtime_admin') then "
        "  grant usage, create on schema realtime to supabase_realtime_admin; "
        "  alter table realtime.messages owner to supabase_realtime_admin; "
        "end if; end $$;",
    )
    if ready.returncode != 0:
        _die(ready, url, "could not prepare extensions")
    # pg_cron can be created only in the server's configured database. This stub
    # records schedule and unschedule so 0017 can run and its rollback can be checked.
    stub = _psql(url, CRON_STUB)
    if stub.returncode != 0:
        _die(stub, url, "could not prepare the cron stub")
    return url


CRON_STUB = """
create schema if not exists cron;
create table if not exists cron.job (
  jobid bigint generated always as identity primary key,
  jobname text,
  schedule text,
  command text
);
create or replace function cron.schedule(job_name text, schedule text, command text)
returns bigint language plpgsql as $$
declare
  id bigint;
begin
  delete from cron.job where jobname = job_name;
  insert into cron.job (jobname, schedule, command)
  values (job_name, schedule, command)
  returning jobid into id;
  return id;
end $$;
create or replace function cron.unschedule(job_name text)
returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = job_name;
  return found;
end $$;
create or replace function cron.unschedule(job_id bigint)
returns boolean language plpgsql as $$
begin
  delete from cron.job where jobid = job_id;
  return found;
end $$;
"""


def _dump_tables(admin: str) -> str:
    """auth.users and storage tables, without triggers or policies that point at public."""
    parts = urlparse(admin)
    env = os.environ.copy()
    if parts.password:
        env["PGPASSWORD"] = parts.password
    args = [
        "-U",
        parts.username or "postgres",
        "-d",
        parts.path.lstrip("/") or "postgres",
        "--schema-only",
        "--no-owner",
        "--no-privileges",
        "-t",
        "auth.users",
    ]
    proc = subprocess.run(
        ["pg_dump", "-h", parts.hostname or "127.0.0.1", "-p", str(parts.port or 5432), *args],
        capture_output=True,
        env=env,
    )
    if proc.returncode != 0 and b"server version mismatch" in proc.stderr:
        name = _container_for_port(str(parts.port or 5432))
        if not name:
            print("refuse: pg_dump does not match the server and no container was found", file=sys.stderr)
            sys.exit(1)
        proc = subprocess.run(["docker", "exec", "-e", "PGPASSWORD", name, "pg_dump", *args], capture_output=True, env=env)
    if proc.returncode != 0:
        err = proc.stderr.decode(errors="replace")
        lines = [line for line in err.splitlines() if "password" not in line.lower() and "://" not in line]
        print(lines[-1] if lines else "could not dump auth and storage", file=sys.stderr)
        sys.exit(proc.returncode or 1)
    kept: list[str] = []
    skip = False
    for line in proc.stdout.decode().splitlines():
        if line.startswith("\\"):
            continue
        if line.startswith("CREATE TRIGGER") or line.startswith("CREATE POLICY"):
            skip = True
            continue
        if skip:
            if line.endswith(");") or line.endswith(";"):
                skip = False
            continue
        kept.append(line)
    return "create schema if not exists auth;\ncreate schema if not exists storage;\n" + "\n".join(kept) + "\n"


def _container_for_port(port: str) -> str:
    listed = subprocess.run(["docker", "ps", "--format", "{{.Names}} {{.Ports}}"], capture_output=True, text=True)
    for line in listed.stdout.splitlines():
        if f":{port}->" in line:
            return line.split()[0]
    return ""


def _materialize(folder: Path) -> list[Path]:
    files: list[Path] = []
    for path in sorted((ROOT / "supabase" / "migrations").glob("*.sql")):
        number = int(path.name.split("_", 1)[0])
        if number <= 12 or number == 15:
            dest = folder / path.name
            dest.write_bytes(path.read_bytes())
            files.append(dest)
    for number, (commit, rel) in PINNED.items():
        dest = folder / Path(rel).name
        dest.write_text(_git_show(commit, rel))
        files.append(dest)
    files.sort(key=lambda path: path.name)
    return files


def _seed_ledger(url: str) -> None:
    """The two ledger tables, as the applier leaves them after 0018."""
    created = _psql(url, path=ROOT / "supabase" / "migrations" / "0036_migration_checksums.sql")
    if created.returncode != 0:
        _die(created, url, "could not create the checksum table")
    seeded = _psql(
        url,
        "create schema if not exists supabase_migrations; "
        "create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text); "
        "insert into supabase_migrations.schema_migrations (version, name) "
        "select v, 'x' from unnest(array['0014', '0015', '0016', '0017', '0018']) v; "
        "insert into private.migration_checksums (version, name, sha256) "
        "select v, 'x', encode(sha256(convert_to(v, 'UTF8')), 'hex') from unnest(array['0014', '0015', '0016', '0017', '0018']) v;",
    )
    if seeded.returncode != 0:
        _die(seeded, url, "could not seed the ledger")


def _ledger(url: str) -> str:
    return _psql(
        url,
        "select (select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations) "
        "|| ' ' || (select string_agg(version, ',' order by version) from private.migration_checksums)",
        tuples_only=True,
    ).stdout.strip()


def _seed_marker(url: str) -> None:
    sql = """
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c3111111-1111-4111-8111-111111111199',
  'authenticated', 'authenticated', 'rollback-marker@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
);
insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
values (
  'd3111111-1111-4111-8111-111111111199',
  'c3111111-1111-4111-8111-111111111199',
  'scheduled', 1, now()
);
insert into public.payments (order_id, status, failure_reason)
values ('d3111111-1111-4111-8111-111111111199', 'failed', 'qa rollback marker');
insert into public.push_dispatches (dedupe_key, user_id, attempt_count)
values ('qa:rollback', 'c3111111-1111-4111-8111-111111111199', 2);
"""
    proc = _psql(url, sql)
    if proc.returncode != 0:
        _die(proc, url, "could not write the data-loss marker")


def _clear_marker(url: str) -> None:
    proc = _psql(
        url,
        "delete from public.push_dispatches where dedupe_key = 'qa:rollback'; "
        "delete from public.payments where order_id = 'd3111111-1111-4111-8111-111111111199'; "
        "delete from public.orders where id = 'd3111111-1111-4111-8111-111111111199'; "
        "delete from auth.users where id = 'c3111111-1111-4111-8111-111111111199';",
    )
    if proc.returncode != 0:
        _die(proc, url, "could not remove the data-loss marker")


def main() -> None:
    admin = os.environ.get("DATABASE_URL", "").strip()
    if not admin:
        print("Set DATABASE_URL", file=sys.stderr)
        sys.exit(2)
    url = _prepare_database(admin)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            files = _materialize(folder)
            names = [path.name for path in files]
            for needed in ("0013_stripe_charge_rejects.sql", "0014_cart_checkout_attempt.sql", "0015_driver_tips.sql", "0016_laundry_payment_ledger.sql", "0017_push_outbox.sql", "0018_sweep_abandoned_carts.sql"):
                if needed not in names:
                    print(f"refuse: missing {needed}", file=sys.stderr)
                    sys.exit(1)
            for path in files:
                number = int(path.name.split("_", 1)[0])
                if number >= 15:
                    break
                _apply_file(url, path)
            _seed_ledger(url)
            # 0010 schedules this only when the pg_cron extension is installed. The
            # stub is not an extension, so put the hosted job there by hand.
            job = _psql(url, "select cron.schedule('flush-push-queue', '*/15 * * * *', 'select public.flush_queued_pushes()')")
            if job.returncode != 0:
                _die(job, url, "could not schedule the 0010 job")
            pre = _snapshot(url)
            for path in files:
                number = int(path.name.split("_", 1)[0])
                if number >= 15:
                    _apply_file(url, path)
            post = _snapshot(url)
            print("applied 0013-0018")

            _seed_marker(url)
            blocked = _rollback(url, "0016")
            if blocked.returncode == 0 or "would destroy rows" not in blocked.stderr:
                print("0016 data-loss guard did not refuse", file=sys.stderr)
                sys.exit(1)
            still = _psql(
                url,
                "select failure_reason from public.payments where failure_reason = 'qa rollback marker'",
                tuples_only=True,
            )
            if still.stdout.strip() != "qa rollback marker":
                print("0016 dropped a column after refusing", file=sys.stderr)
                sys.exit(1)
            blocked17 = _rollback(url, "0017", previous_edge=True)
            if blocked17.returncode == 0 or "would destroy rows" not in blocked17.stderr:
                print("0017 data-loss guard did not refuse", file=sys.stderr)
                sys.exit(1)
            print("0016 and 0017 refused while rows were present")
            _clear_marker(url)

            rollback_0018 = folder / "0018_rollback.sql"
            rollback_0018.write_text(_git_show(*ROLLBACK_0018))
            undone = _psql(url, path=rollback_0018)
            if undone.returncode != 0:
                _die(undone, url, "0018 rollback failed")
            # 0018 replaces 0014's partial index, and dropping 0018's columns drops that
            # index. 0018's rollback does not put the 0014 index back.
            restored = _psql(
                url,
                "drop index if exists public.retail_orders_abandoned_pending_idx; "
                "create index retail_orders_abandoned_pending_idx on public.retail_orders (created_at) "
                "where status = 'pending_payment' and (checkout_attempt_id is null or checkout_attempt_id like 'drv:%');",
            )
            if restored.returncode != 0:
                _die(restored, url, "could not restore the 0014 index")
            plain = _psql(
                url,
                "insert into auth.users ("
                "instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, "
                "raw_app_meta_data, raw_user_meta_data, created_at, updated_at, "
                "confirmation_token, email_change, email_change_token_new, recovery_token, "
                "is_sso_user, is_anonymous) values ("
                "'00000000-0000-0000-0000-000000000000', "
                "'c3111111-1111-4111-8111-111111111188', "
                "'authenticated', 'authenticated', 'rollback-keep@rapidual.test', 'test-not-a-login', now(), "
                "'{\"provider\":\"email\",\"providers\":[\"email\"]}', '{}', now(), now(), '', '', '', '', false, false); "
                "insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values ("
                "'d3111111-1111-4111-8111-111111111188', "
                "'c3111111-1111-4111-8111-111111111188', 'scheduled', 1, now()); "
                "insert into public.payments (order_id, status) values ("
                "'d3111111-1111-4111-8111-111111111188', 'failed');",
            )
            if plain.returncode != 0:
                _die(plain, url, "could not insert a booking row")
            counts_before = _psql(
                url,
                "select (select count(*) from public.orders) || ' ' || (select count(*) from public.payments)",
                tuples_only=True,
            ).stdout.strip()
            for version in ("0017", "0016", "0015"):
                result = _rollback(url, version, previous_edge=version == "0017")
                if result.returncode != 0:
                    err = [line for line in result.stderr.splitlines() if line.strip()]
                    print(err[-1] if err else f"{version} rollback failed", file=sys.stderr)
                    sys.exit(result.returncode)
                print(result.stdout.strip())
            if _ledger(url) != "0014,0018 0014,0018":
                print("a rolled-back version is still in the ledger", file=sys.stderr)
                sys.exit(1)
            print("0015, 0016, and 0017 are out of the ledger, so a fixed file can be applied")
            rolled = _snapshot(url)
            if rolled != pre:
                _show_diff(pre, rolled)
                sys.exit(1)
            print("schema matches the pre-0015 dump")
            counts_after = _psql(
                url,
                "select (select count(*) from public.orders) || ' ' || (select count(*) from public.payments)",
                tuples_only=True,
            ).stdout.strip()
            if counts_after != counts_before:
                print("rollback changed orders or payments row counts", file=sys.stderr)
                sys.exit(1)
            print(f"orders and payments counts unchanged ({counts_after})")
            removed = _psql(
                url,
                "delete from public.payments where order_id = 'd3111111-1111-4111-8111-111111111188'; "
                "delete from public.orders where id = 'd3111111-1111-4111-8111-111111111188'; "
                "delete from auth.users where id = 'c3111111-1111-4111-8111-111111111188';",
            )
            if removed.returncode != 0:
                _die(removed, url, "could not remove the booking row after the count check")
            queue = _psql(
                url,
                "select schedule || ' ' || command from cron.job where jobname = 'flush-push-queue'",
                tuples_only=True,
            )
            dead = _psql(url, "select count(*) from cron.job where jobname = 'push-dead-letters'", tuples_only=True)
            if queue.stdout.strip() != "*/15 * * * * select public.flush_queued_pushes()" or dead.stdout.strip() != "0":
                print("flush-push-queue was not restored to the 0010 schedule", file=sys.stderr)
                sys.exit(1)
            print("flush-push-queue is every 15 minutes and push-dead-letters is gone")
            for path in files:
                number = int(path.name.split("_", 1)[0])
                if number >= 15:
                    _apply_file(url, path)
            again = _snapshot(url)
            if again != post:
                _show_diff(post, again)
                sys.exit(1)
            print("schema matches the post-0018 dump after re-apply")

            _seed_marker(url)
            forced = _rollback(url, "0016", force=True)
            if forced.returncode != 0:
                err = [line for line in forced.stderr.splitlines() if line.strip()]
                print(err[-1] if err else "force-data-loss failed", file=sys.stderr)
                sys.exit(forced.returncode or 1)
            gone = _psql(
                url,
                "select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'payments' and column_name = 'failure_reason'",
                tuples_only=True,
            )
            if gone.stdout.strip() != "0":
                print("--force-data-loss left failure_reason in place", file=sys.stderr)
                sys.exit(1)
            print("--force-data-loss dropped the 0016 columns")
        print("round trip ok")
    finally:
        _psql(admin, f"drop database if exists {SCRATCH} with (force)")


def _show_diff(before: str, after: str) -> None:
    import difflib

    diff = list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=1))
    print("schema diff:", file=sys.stderr)
    print("\n".join(diff[:120]), file=sys.stderr)


if __name__ == "__main__":
    main()
