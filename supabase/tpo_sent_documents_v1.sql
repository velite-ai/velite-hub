-- Sent documents: remember the exact file that went to the party (it stays the same even if the invoice is replaced later).
alter table public.tpo_wa_messages add column if not exists doc_path text;
comment on column public.tpo_wa_messages.doc_path is 'File in the tpo-proofs bucket that went with this message';

-- Past sends: the file sent is the newest one of that kind uploaded on the order before the send. Only empty paths are filled; safe to run again.
update public.tpo_wa_messages m set doc_path = (
  select o.name from storage.objects o
  where o.bucket_id = 'tpo-proofs' and o.created_at <= m.created_at
    and o.name like m.order_id::text || '/' || case when m.body like '📎 Invoice-%' then 'invoice' else 'bilty' end || '-%'
  order by o.created_at desc limit 1)
where m.direction = 'out' and m.doc_path is null and m.entry_id is null and m.order_id is not null and (m.body like '📎 Invoice-%' or m.body like '📎 Bilty-%');

update public.tpo_dispatch_mails m set attachments = (
  select jsonb_agg(case when a ? 'path' then a else a || coalesce((
    select jsonb_build_object('path', o.name) from storage.objects o
    where o.bucket_id = 'tpo-proofs' and o.created_at <= m.sent_at and o.name like m.order_id::text || '/' || (a->>'kind') || '-%'
    order by o.created_at desc limit 1), '{}'::jsonb) end order by n)
  from jsonb_array_elements(m.attachments) with ordinality x(a, n))
where m.entry_id is null and m.order_id is not null and jsonb_typeof(m.attachments) = 'array' and jsonb_array_length(m.attachments) > 0
  and exists (select 1 from jsonb_array_elements(m.attachments) a where not a ? 'path');
