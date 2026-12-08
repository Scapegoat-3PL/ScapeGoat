begin;
-- Organization = existing warehouse record for v1. No data duplication.
alter table sg_portal_private.members drop constraint members_role_check;
alter table sg_portal_private.members add constraint members_role_check check(role in ('owner','manager','viewer'));
create table sg_portal_private.platform_admins(user_id uuid primary key references auth.users(id) on delete cascade);
create table sg_portal_private.platform_bootstrap(email text primary key, expires_at timestamptz not null);
create table sg_portal_private.invites(
 invite_id uuid primary key default gen_random_uuid(),
 warehouse_id uuid not null references public.warehouses(warehouse_id) on delete cascade,
 email text not null check(email=lower(trim(email))),
 role text not null check(role in ('owner','manager','viewer')),
 invited_by uuid not null,
 state text not null default 'pending' check(state in ('pending','accepted','revoked')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '7 days',
 accepted_by uuid,
 unique(warehouse_id,email)
);
create table sg_portal_private.apps(
 app_key text primary key,
 app_name text not null,
 status text not null check(status in ('available','planned'))
);
insert into sg_portal_private.apps values ('crm','CRM','available'),('quotes','Quoting','available'),('wms','Warehouse Management','planned'),('contracts','Contracts','planned'),('analytics','Analytics','available');
create table sg_portal_private.entitlements(
 warehouse_id uuid not null references public.warehouses(warehouse_id) on delete cascade,
 app_key text not null references sg_portal_private.apps(app_key),
 enabled boolean not null,
 primary key(warehouse_id,app_key)
);
alter table sg_portal_private.platform_admins enable row level security;
alter table sg_portal_private.platform_bootstrap enable row level security;
alter table sg_portal_private.invites enable row level security;
alter table sg_portal_private.apps enable row level security;
alter table sg_portal_private.entitlements enable row level security;
revoke all on all tables in schema sg_portal_private from public,anon,authenticated;
create function sg_portal_private.dispatch_v2(p_action text,p_warehouse uuid,p_lead text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); em text; admin boolean; r text; target uuid; target_role text; e text; i uuid; a text;
begin
 if u is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select lower(email) into em from auth.users where id=u and email_confirmed_at is not null;
 if em is null then raise exception 'Verified email required' using errcode='42501'; end if;
 if p_action='claim' then
   if exists(select 1 from sg_portal_private.platform_bootstrap b where b.email=em and b.expires_at>now()) then
     insert into sg_portal_private.platform_admins values(u) on conflict do nothing;
     delete from sg_portal_private.platform_bootstrap where email=em;
   end if;
   with accepted as (
     update sg_portal_private.invites set state='accepted',accepted_by=u where email=em and state='pending' and expires_at>now() returning warehouse_id,role
   ) insert into sg_portal_private.members(user_id,warehouse_id,role) select u,warehouse_id,role from accepted on conflict do nothing;
 end if;
 select exists(select 1 from sg_portal_private.platform_admins where user_id=u) into admin;
 if p_action in ('claim','identity') then
   return jsonb_build_object('email',em,'platform_admin',admin,'warehouses',sg_portal_private.dispatch('warehouses',null,null,'{}'));
 end if;
 if p_action='warehouses' then return sg_portal_private.dispatch('warehouses',null,null,'{}'); end if;
 if p_action='organizations' then
   if not admin then raise exception 'Platform administrator required' using errcode='42501'; end if;
   return coalesce((select jsonb_agg(jsonb_build_object('warehouse_id',w.warehouse_id,'warehouse_name',w.warehouse_name,'city',w.city,'active',w."Active",'users',(select count(*) from sg_portal_private.members m where m.warehouse_id=w.warehouse_id)) order by w.warehouse_name) from public.warehouses w),'[]'::jsonb);
 end if;
 select role into r from sg_portal_private.members where user_id=u and warehouse_id=p_warehouse;
 if p_action in ('team','invite','revoke_invite','remove_member','set_app') then
   if not admin and r is distinct from 'owner' then raise exception 'Organization administrator required' using errcode='42501'; end if;
   if not exists(select 1 from public.warehouses where warehouse_id=p_warehouse) then raise exception 'Unknown organization'; end if;
   if p_action='team' then
     return jsonb_build_object('members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'email',a.email,'role',m.role) order by a.email) from sg_portal_private.members m join auth.users a on a.id=m.user_id where m.warehouse_id=p_warehouse),'[]'::jsonb),
     'invites',coalesce((select jsonb_agg(jsonb_build_object('invite_id',v.invite_id,'email',v.email,'role',v.role,'state',case when v.state='pending' and v.expires_at<=now() then 'expired' else v.state end,'expires_at',v.expires_at) order by v.created_at desc) from sg_portal_private.invites v where v.warehouse_id=p_warehouse and v.state<>'accepted'),'[]'::jsonb));
   end if;
   if p_action='invite' then
     e:=lower(trim(p_data->>'email'));target_role:=p_data->>'role';
     if e is null or length(e)>254 or e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or target_role is null or target_role not in ('owner','manager','viewer') or (target_role='owner' and not admin) then raise exception 'Invalid email or role'; end if;
     if exists(select 1 from sg_portal_private.members m join auth.users a on a.id=m.user_id where m.warehouse_id=p_warehouse and lower(a.email)=e) then raise exception 'User already belongs to this organization'; end if;
     if exists(select 1 from sg_portal_private.invites v where v.warehouse_id=p_warehouse and v.email=e and v.role='owner' and not admin) then raise exception 'Platform administrator required'; end if;
     insert into sg_portal_private.invites(warehouse_id,email,role,invited_by) values(p_warehouse,e,target_role,u)
       on conflict(warehouse_id,email) do update set role=excluded.role,invited_by=u,state='pending',created_at=now(),expires_at=now()+interval '7 days',accepted_by=null returning invite_id into i;
     insert into sg_portal_private.activity(warehouse_id,actor,kind,detail) values(p_warehouse,u,'invite',jsonb_build_object('email',e,'role',target_role));
     return jsonb_build_object('invite_id',i,'email',e,'role',target_role);
   end if;
   if p_action='revoke_invite' then
     update sg_portal_private.invites set state='revoked' where warehouse_id=p_warehouse and invite_id=(p_data->>'invite_id')::uuid and state='pending' and (role<>'owner' or admin);
     return jsonb_build_object('saved',found);
   end if;
   if p_action='remove_member' then
     target:=(p_data->>'user_id')::uuid;
     if target=u then raise exception 'Cannot remove your own account'; end if;
     delete from sg_portal_private.members where warehouse_id=p_warehouse and user_id=target and role<>'owner';
     if not found then raise exception 'Account not removable; owner changes require controlled transfer'; end if;
     insert into sg_portal_private.activity(warehouse_id,actor,kind,detail) values(p_warehouse,u,'remove_member',jsonb_build_object('user_id',target));
     return jsonb_build_object('saved',true);
   end if;
   if p_action='set_app' then
     if not admin then raise exception 'Platform administrator required' using errcode='42501'; end if;
     a:=p_data->>'app_key';
     if a='crm' or a is null or not exists(select 1 from sg_portal_private.apps where app_key=a and status='available') or jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'Invalid app'; end if;
     insert into sg_portal_private.entitlements values(p_warehouse,a,(p_data->>'enabled')::boolean) on conflict(warehouse_id,app_key) do update set enabled=excluded.enabled;
     return jsonb_build_object('saved',true);
   end if;
 end if;
 if r is null then raise exception 'Organization membership required' using errcode='42501'; end if;
 if p_action='apps' then
   return (select jsonb_agg(jsonb_build_object('app_key',a.app_key,'app_name',a.app_name,'status',a.status,'enabled',a.status='available' and coalesce(e.enabled,true)) order by a.app_key) from sg_portal_private.apps a left join sg_portal_private.entitlements e on e.app_key=a.app_key and e.warehouse_id=p_warehouse);
 end if;
 if p_action in ('stage','note') and r='viewer' then raise exception 'Read-only role' using errcode='42501'; end if;
 if p_action='detail' and exists(select 1 from sg_portal_private.entitlements where warehouse_id=p_warehouse and app_key='quotes' and not enabled) then
   return jsonb_set(sg_portal_private.dispatch(p_action,p_warehouse,p_lead,p_data),'{quotes}','[]'::jsonb);
 end if;
 if p_action in ('overview','detail','settings','stage','note') then return sg_portal_private.dispatch(p_action,p_warehouse,p_lead,p_data); end if;
 raise exception 'Unknown action';
end $$;
revoke all on function sg_portal_private.dispatch_v2(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function sg_portal_private.dispatch_v2(text,uuid,text,jsonb) to authenticated;
revoke execute on function sg_portal_private.dispatch(text,uuid,text,jsonb) from authenticated;
create or replace function public.sg_portal(p_action text,p_warehouse uuid default null,p_lead text default null,p_data jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select sg_portal_private.dispatch_v2(p_action,p_warehouse,p_lead,p_data)$$;
commit;