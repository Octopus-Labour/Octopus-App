-- Customer contact and billing details: accounts email, company ABN and the
-- DC (distribution centre) manager's phone and email. All optional.
--
-- Run this in the Supabase SQL editor.

alter table customers
  add column if not exists accounts_email text,
  add column if not exists abn text,
  add column if not exists dc_manager_phone text,
  add column if not exists dc_manager_email text;
