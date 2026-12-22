-- Staged migration. Apply only together with verified Jotform handoff.
create table public.warehouse_registration_sessions (
 warehouse_id uuid primary key references public.warehouses(warehouse_id) on delete cascade,
 token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
 contact_name text not null,
 contact_email text not null,
 phone text not null,
 website text not null,
 zip text not null,
 objective text not null,
 opportunities boolean not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '30 days',
 completed_at timestamptz,
 verified_submission_id text unique
);
alter table public.warehouse_registration_sessions enable row level security;
revoke all on public.warehouse_registration_sessions from public,anon,authenticated;
grant select,insert,update on public.warehouse_registration_sessions to service_role;

create function public.register_warehouse_stage1(p jsonb,h text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare wid uuid; existing public.warehouse_registration_sessions%rowtype;
n text:=trim(p->>'warehouse_name'); s text:=trim(p->>'street'); c text:=trim(p->>'city'); st text:=upper(trim(p->>'state')); em text:=lower(trim(p->>'contact_email')); opt boolean;
begin
if h is null or h !~ '^[a-f0-9]{64}$' or jsonb_typeof(p->'opportunities') is distinct from 'boolean' or
 n is null or length(n) not between 2 and 160 or s is null or length(s) not between 3 and 200 or c is null or length(c) not between 2 and 100 or
 st is null or st !~ '^(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)$' or
 em is null or length(em)>254 or em !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or
 coalesce(length(trim(p->>'contact_name')),0) not between 2 and 150 or
 coalesce(length(trim(p->>'phone')),0) not between 7 and 40 or
 coalesce(length(trim(p->>'website')),0)>300 or
 coalesce(trim(p->>'zip'),'') !~ '^[0-9]{5}(-[0-9]{4})?$' or
 coalesce(length(trim(p->>'objective')),0) not between 1 and 500
then raise exception 'invalid registration'; end if;
opt:=(p->>'opportunities')::boolean;
perform pg_advisory_xact_lock(hashtextextended(lower(n)||'|'||lower(c)||'|'||st,0));
select * into existing from public.warehouse_registration_sessions where token_hash=h and expires_at>now();
if found then
 if existing.contact_email<>em then raise exception 'registration unavailable'; end if;
 return jsonb_build_object('warehouse_id',existing.warehouse_id,'opportunities',existing.opportunities);
end if;
-- Never overwrite an existing warehouse or reveal its contact data.
if exists(select 1 from public.warehouses w where lower(trim(w.warehouse_name))=lower(n) and lower(trim(coalesce(w.city,'')))=lower(c) and upper(trim(coalesce(w.state,'')))=st and (lower(trim(coalesce(w.street,'')))=lower(s) or coalesce(trim(w.street),'')='')) then
 raise exception 'registration unavailable';
end if;
insert into public.warehouses(warehouse_name,street,city,state,warehouse_email,tier,"Active") values(n,s,c,st,em,case when opt then '4' else '99' end,false) returning warehouse_id into wid;
insert into public.warehouse_registration_sessions(warehouse_id,token_hash,contact_name,contact_email,phone,website,zip,objective,opportunities)
values(wid,h,trim(p->>'contact_name'),em,trim(p->>'phone'),coalesce(trim(p->>'website'),''),trim(p->>'zip'),trim(p->>'objective'),opt);
return jsonb_build_object('warehouse_id',wid,'opportunities',opt);
end $$;
revoke all on function public.register_warehouse_stage1(jsonb,text) from public,anon,authenticated;
grant execute on function public.register_warehouse_stage1(jsonb,text) to service_role;

create function public.guard_registered_warehouse() returns trigger
language plpgsql security invoker set search_path='' as $$
declare r public.warehouse_registration_sessions%rowtype;
begin
select * into r from public.warehouse_registration_sessions where warehouse_id=new.warehouse_id;
if not found then return new; end if;
if not r.opportunities then new.tier:='99'; new."Active":=false;
elsif r.completed_at is null then new.tier:='4'; new."Active":=false;
elsif new."Active" is true and not exists(select 1 from public.warehouse_representation_agreements a where a.warehouse_id=new.warehouse_id and a.submission_id=r.verified_submission_id and a.warehouse_signed_at is not null and a.hawkish_signed_at is not null and a.verified_at is not null) then new."Active":=false;
end if;
return new;
end $$;
revoke all on function public.guard_registered_warehouse() from public,anon,authenticated;
grant execute on function public.guard_registered_warehouse() to service_role;
create trigger guard_registered_warehouse before update on public.warehouses for each row execute function public.guard_registered_warehouse();
