-- Copy the BOM app's data into the Hub every 5 minutes (the bom-sync edge function accepts the Hub's cron key, like the regulatory jobs).
select cron.schedule('hub-bom-sync', '*/5 * * * *', $x$ do $y$ declare k text; begin
  select value into k from public.hub_reg_config where key='cron_key';
  perform http_set_curlopt('CURLOPT_TIMEOUT','100'); perform http_set_curlopt('CURLOPT_CONNECTTIMEOUT','20');
  perform http(('POST','https://ynoxxwkcuchvstsfxtqw.supabase.co/functions/v1/bom-sync', array[http_header('x-cron-key',k)], 'application/json', '{}')::http_request);
end $y$; $x$);
