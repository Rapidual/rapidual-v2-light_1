-- Supabase's own Postgres comes with these. A plain one doesn't, so these are the parts our database calls.
-- Only for a throwaway test database. Nothing here sends anything or keeps a secret safe.
create schema extensions;
create extension pgcrypto schema extensions;
create extension pg_trgm schema extensions;
create extension "uuid-ossp" schema extensions;
create extension postgis schema extensions;

-- Web requests from the database. This writes down what would have been sent, and sends nothing.
create schema net;
create table net._http_response (id bigint, status_code integer, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz not null default now());
create table net.http_request_queue (id bigint generated always as identity primary key, method text not null default 'POST', url text, headers jsonb, body jsonb, timeout_milliseconds integer);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint
  language sql security definer set search_path = net as $$ insert into net.http_request_queue (url, headers, body, timeout_milliseconds) values (url, headers, body, timeout_milliseconds) returning id $$;

create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text not null default '', secret text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create view vault.decrypted_secrets as select *, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
  language sql as $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;

-- Jobs are listed, not run. The UI tests don't wait on any of them.
create schema cron;
create table cron.job (jobid bigint generated always as identity primary key, schedule text, command text, nodename text default 'localhost', nodeport integer default 5432, database text default current_database(), username text default current_user, active boolean not null default true, jobname text);
create table cron.job_run_details (jobid bigint, runid bigint generated always as identity primary key, status text, return_message text, start_time timestamptz, end_time timestamptz);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid $$;
create function cron.unschedule(job_id bigint) returns boolean language sql as $$ delete from cron.job where jobid = job_id returning true $$;
create function cron.unschedule(job_name text) returns boolean language sql as $$ delete from cron.job where jobname = job_name returning true $$;

create schema graphql_public;
do $$ declare s text; begin
  foreach s in array array['extensions', 'net', 'vault', 'cron', 'graphql_public'] loop
    execute format('grant usage on schema %I to postgres, anon, authenticated, service_role', s);
    execute format('grant all on all tables in schema %I to postgres', s);
    execute format('grant all on all functions in schema %I to postgres', s);
  end loop;
end $$;
grant all on all functions in schema extensions to anon, authenticated, service_role;
