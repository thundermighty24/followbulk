begin;

drop view public.services_with_pricing;

alter table public.services
  alter column min_quantity type integer using min_quantity::integer,
  alter column max_quantity type integer using max_quantity::integer;

create view public.services_with_pricing
with (security_invoker = true)
as
select
  s.id,
  s.provider_service_id,
  s.name,
  s.category,
  s.description,
  s.rate as provider_rate,
  s.min_quantity,
  s.max_quantity,
  s.active,
  s.markup_percent,
  coalesce(s.markup_percent, cp.markup_percent, ps.default_markup, 30::numeric) as effective_markup_percent,
  round(s.rate * (1::numeric + coalesce(s.markup_percent, cp.markup_percent, ps.default_markup, 30::numeric) / 100::numeric), 4) as customer_rate
from public.services s
left join public.followbulk_category_pricing cp on cp.category = s.category
cross join public.followbulk_pricing_settings ps
where ps.id = true;

commit;
