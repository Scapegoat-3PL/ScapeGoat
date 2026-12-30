begin;
alter table public.sg_opportunity_rate_quote_deliveries add column if not exists cc_email text check (cc_email is null or length(cc_email) between 5 and 254);
alter table public.sg_opportunity_rate_quote_deliveries drop constraint if exists sg_opportunity_rate_quote_deliveries_channel_check;
alter table public.sg_opportunity_rate_quote_deliveries add constraint sg_opportunity_rate_quote_deliveries_channel_check check(channel in ('customer','warehouse','sales','manager'));
commit;