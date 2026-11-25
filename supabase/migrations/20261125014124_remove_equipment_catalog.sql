-- Deploy the equipment forms without the Icecat endpoints and sync job before applying.
drop function public.search_equipment_catalog(text, text, text, text, text);
drop function public.claim_equipment_catalog_sync(text, uuid);
drop function public.import_equipment_catalog_batch(text, uuid, timestamp, jsonb);
drop function public.finish_equipment_catalog_sync(text, uuid, timestamp, text);

drop table public.equipment_catalog_provider_products;
drop table public.equipment_catalog_models;
drop table public.equipment_catalog_manufacturers;
drop table public.equipment_catalog_sync_state;
