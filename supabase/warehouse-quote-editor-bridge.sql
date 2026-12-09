create table if not exists sg_portal_private.editor_sessions(
 link_id uuid primary key references public.sg_opportunity_rate_quote_links(link_id) on delete cascade,
 warehouse_id uuid not null references public.warehouses(warehouse_id),
 user_id uuid not null references auth.users(id),
 expires_at timestamptz not null
);
alter table sg_portal_private.editor_sessions enable row level security;
revoke all on sg_portal_private.editor_sessions from public,anon,authenticated;
create or replace function sg_portal_private.issue_editor_session(p_warehouse uuid,p_lead text,p_data jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); target uuid; access text; expiry timestamptz:=now()+interval '15 minutes'; link uuid;
begin
 if u is null or not exists(select 1 from auth.users where id=u and email_confirmed_at is not null) or not exists(select 1 from sg_portal_private.members m where m.user_id=u and m.warehouse_id=p_warehouse and m.role in ('owner','manager')) then raise exception 'Quote editor requires warehouse owner or manager' using errcode='42501'; end if;
 if exists(select 1 from sg_portal_private.entitlements e where e.warehouse_id=p_warehouse and e.app_key='quotes' and not e.enabled) then raise exception 'Quotes application disabled' using errcode='42501'; end if;
 if not exists(select 1 from public.warehouses w where w.warehouse_id=p_warehouse and not w.is_onboarding_validation) or not exists(select 1 from public."VacancyChain" l where l.warehouse_id=p_warehouse and l.lead_id=p_lead) then raise exception 'Opportunity access denied' using errcode='42501'; end if;
 select q.quote_id into target from public.sg_opportunity_rate_quotes q where q.warehouse_id=p_warehouse and q.hwk_id=p_lead and q.quote_id=(p_data->>'quote_id')::uuid and q.status in ('draft','ready_to_publish','finalized','published') for share;
 if target is null then raise exception 'Quote not found or no longer editable' using errcode='42501'; end if;
 -- Keep only one active portal-issued capability per user and warehouse quote.
 update public.sg_opportunity_rate_quote_links l set revoked_at=now() from sg_portal_private.editor_sessions s where s.link_id=l.link_id and s.user_id=u and s.warehouse_id=p_warehouse and l.quote_id=target and l.revoked_at is null and l.expires_at>now();
 access:=rtrim(translate(encode(extensions.gen_random_bytes(32),'base64'),'+/','-_'),'=');
 insert into public.sg_opportunity_rate_quote_links(quote_id,token_hash,expires_at) values(target,encode(extensions.digest(access,'sha256'),'hex'),expiry) returning link_id into link;
 insert into sg_portal_private.editor_sessions(link_id,warehouse_id,user_id,expires_at) values(link,p_warehouse,u,expiry);
 insert into sg_portal_private.activity(warehouse_id,lead_id,actor,kind,detail) values(p_warehouse,p_lead,u,'quote_editor_opened',jsonb_build_object('quote_id',target,'expires_at',expiry));
 return jsonb_build_object('url','https://rates.scapegoat3plwarehouserates.com/?quote_id='||target::text||'#access_token='||access,'expires_at',expiry);
end $$;
revoke all on function sg_portal_private.issue_editor_session(uuid,text,jsonb) from public,anon,authenticated;
create or replace function sg_portal_private.revoke_member_editor_sessions() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or (tg_op='UPDATE' and (new.role not in ('owner','manager') or new.warehouse_id<>old.warehouse_id or new.user_id<>old.user_id)) then
 update public.sg_opportunity_rate_quote_links l set revoked_at=now() from sg_portal_private.editor_sessions s where s.link_id=l.link_id and s.user_id=old.user_id and s.warehouse_id=old.warehouse_id and l.revoked_at is null and l.expires_at>now();
 end if;
 return null;
end $$;
revoke all on function sg_portal_private.revoke_member_editor_sessions() from public,anon,authenticated;
drop trigger if exists sg_revoke_member_editor_sessions on sg_portal_private.members;
create trigger sg_revoke_member_editor_sessions after update or delete on sg_portal_private.members for each row execute function sg_portal_private.revoke_member_editor_sessions();
do $patch$ declare def text; needle text:=' if p_action=''claim'' then'; replacement text:=' if p_action=''open_quote_editor'' then return sg_portal_private.issue_editor_session(p_warehouse,p_lead,p_data); end if;'||chr(10)||needle;
begin select pg_get_functiondef('sg_portal_private.dispatch_v2(text,uuid,text,jsonb)'::regprocedure) into def;
if position('sg_portal_private.issue_editor_session' in def)=0 then if position(needle in def)=0 then raise exception 'Missing workspace extension hook'; end if; execute replace(def,needle,replacement); end if; end $patch$;