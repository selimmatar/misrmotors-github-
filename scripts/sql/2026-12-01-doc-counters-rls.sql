-- APPLIED 2026-12-01 (migration doc_counters_rls), on the owner's go. Verified: RLS on, anon sees 0 rows, server key sees all.
-- Supabase security alert rls_disabled_in_public: document_number_counters was left without RLS
-- (the 2026-10-28 lockdown meant to cover it). Only server routes (service role, which bypasses RLS)
-- take numbers, so RLS with no policies closes it to the public keys without changing numbering.
alter table public.document_number_counters enable row level security;
