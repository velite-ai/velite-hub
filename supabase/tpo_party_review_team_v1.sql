-- Party review opened to everyone with Third-Party access (they record answers only; nothing here changes tpo_parties). Applied 17 Dec 2026.
drop policy if exists tpr_match_all on public.tpo_party_review_match;
create policy tpr_match_all on public.tpo_party_review_match for all using (public.hub_can_quotes_admin() or public.hub_can_tpo()) with check (public.hub_can_quotes_admin() or public.hub_can_tpo());
drop policy if exists tpr_dupes_all on public.tpo_party_review_dupes;
create policy tpr_dupes_all on public.tpo_party_review_dupes for all using (public.hub_can_quotes_admin() or public.hub_can_tpo()) with check (public.hub_can_quotes_admin() or public.hub_can_tpo());
