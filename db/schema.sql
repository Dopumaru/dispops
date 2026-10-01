-- db/schema.sql — retrato completo do schema do dispops
--
-- Fonte da verdade versionada do banco. Rodar este arquivo num Postgres vazio
-- reproduz a estrutura inteira do sistema: 23 tabelas, constraints, índices e
-- as 8 funções RPC.
--
-- ESCOPO: apenas objetos com prefixo `dops_`. O banco de produção é
-- COMPARTILHADO com outro sistema da empresa (tabelas `ht_contacts`,
-- `campaigns`, `scheduled_campaigns` etc.), que não pertencem a este
-- repositório e deliberadamente ficam de fora daqui.
--
-- NÃO COBERTO por este arquivo: políticas de RLS, grants por role e os dados.
--
-- Como regenerar: ver db/README.md, que traz a query de extração.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- TABELAS
-- ═══════════════════════════════════════════════════════════════════════════

-- Bots de disparo (token do Telegram + configuração por bot)
create table if not exists public.dops_bots (
  id uuid default gen_random_uuid() not null,
  name text not null,
  token text not null,
  username text,
  created_at timestamp with time zone default now(),
  workspace_id bigint,
  color text,
  -- As três colunas ai_* abaixo são resquício da geração de copy por IA,
  -- removida do código. Continuam aqui porque existem em produção, mas
  -- nenhuma linha do sistema lê ou escreve nelas. Ver db/README.md.
  ai_persona text,
  ai_knowledge text,
  ai_max_paragraphs integer,
  tracking_domain text
);

-- Campanhas de disparo (imediatas, agendadas, sequências e variantes de A/B)
create table if not exists public.dops_campaigns (
  id text not null,
  bot_id uuid,
  bot_token text,
  type text default 'text'::text,
  message text,
  caption text,
  file_url text,
  file_type text,
  buttons jsonb,
  parse_mode text,
  leads_source text,
  leads_count integer default 0,
  sent integer default 0,
  failed integer default 0,
  canceled integer default 0,
  status text default 'running'::text,
  rate_per_sec numeric,
  duration_sec integer,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  is_sequence boolean default false,
  sequence_steps jsonb,
  is_reengage boolean default false not null,
  track_clicks boolean default false not null,
  ab_test_id text,
  ab_variant text,
  created_by text,
  canceled_by text,
  paused_by text,
  template_id uuid,
  messages_deleted_at timestamp with time zone,
  messages_deleted_count integer,
  messages_delete_failed_count integer,
  messages_deleted_by text
);

-- Agendamentos, incluindo séries recorrentes (recurring_parent_id aponta para
-- a primeira ocorrência da família)
create table if not exists public.dops_scheduled (
  id uuid default gen_random_uuid() not null,
  bot_id uuid,
  bot_token text,
  bot_username text,
  label text,
  type text default 'text'::text,
  message text,
  message_override text,
  caption text,
  file_url text,
  file_type text,
  buttons jsonb,
  parse_mode text,
  leads_source text,
  tag_filter text,
  sheets_url text,
  label_id text,
  leads_count integer default 0,
  rate_per_sec numeric default 10,
  status text default 'pending'::text,
  scheduled_at timestamp with time zone not null,
  delay_minutes integer default 0,
  is_recurring boolean default false,
  recurrence_type text,
  recurrence_time text,
  recurrence_days text[],
  recurrence_end_date date,
  recurring_parent_id uuid,
  campaign_id text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  list_id uuid,
  contact_status text,
  sheets_tag text,
  contacts_bot_username text,
  track_clicks boolean default false not null,
  created_by text,
  canceled_by text,
  template_id uuid
);

-- Leads de um agendamento, guardados em lotes (batch_index) para não estourar
-- o tamanho de linha com bases grandes
create table if not exists public.dops_scheduled_leads (
  id uuid default gen_random_uuid() not null,
  schedule_id uuid,
  batch_index integer default 0,
  leads jsonb not null,
  created_at timestamp with time zone default now()
);

-- Contatos vindos de sistemas externos (CRM, n8n, o próprio bot).
-- previous_status guarda o status anterior de quem foi marcado como
-- 'bloqueado', para permitir restaurar no reengajamento.
create table if not exists public.dops_contacts (
  id bigserial not null,
  user_id bigint not null,
  first_name text,
  status text default 'frio'::text not null,
  workspace_id bigint not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  previous_status text
);

-- Listas de leads persistidas (upload de CSV)
create table if not exists public.dops_lists (
  id uuid default gen_random_uuid() not null,
  name text not null,
  bot_id uuid,
  leads_count integer default 0 not null,
  created_at timestamp with time zone default now() not null
);

create table if not exists public.dops_list_leads (
  id bigserial not null,
  list_id uuid not null,
  user_id text not null,
  first_name text,
  created_at timestamp with time zone default now() not null
);

-- Cliques rastreados nos botões tipo URL
create table if not exists public.dops_clicks (
  id bigserial not null,
  campaign_id text not null,
  contact_id text not null,
  target_url text,
  clicked_at timestamp with time zone default now() not null,
  button_label text
);

-- Mensagens enviadas, guardadas só para viabilizar o botão "Apagar mensagens".
-- Tem purga por retenção (ver CAMPAIGN_RETENTION_DAYS no worker).
create table if not exists public.dops_sent_messages (
  id uuid default gen_random_uuid() not null,
  campaign_id text not null,
  chat_id text not null,
  message_id bigint not null,
  created_at timestamp with time zone default now() not null
);

-- Templates de mensagem reutilizáveis
create table if not exists public.dops_templates (
  id uuid default gen_random_uuid() not null,
  name text not null,
  file_type text default 'text'::text not null,
  message text default ''::text not null,
  file_url text,
  buttons jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  bot_id uuid,
  created_by text
);

-- URLs salvas (com UTM/btag) para reuso nos botões
create table if not exists public.dops_links (
  id serial not null,
  name text not null,
  url text not null,
  bot_id uuid,
  created_by text,
  created_at timestamp with time zone default now() not null
);

-- Planilhas Google cadastradas (fonte de leads legada, em desuso)
create table if not exists public.dops_sheets (
  id uuid default gen_random_uuid() not null,
  name text not null,
  url text not null,
  tag_filter text,
  created_at timestamp with time zone default now()
);

-- ── Teste A/B ──────────────────────────────────────────────────────────────

create table if not exists public.dops_ab_tests (
  id text not null,
  label text,
  bot_id text not null,
  status text default 'running'::text not null,
  current_variant_index integer default 0 not null,
  variants jsonb not null,
  rate_per_sec integer,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.dops_ab_test_leads (
  id bigserial not null,
  ab_test_id text not null,
  variant text not null,
  leads jsonb not null,
  created_at timestamp with time zone default now() not null
);

-- ── Grupos do Telegram (disparo) ───────────────────────────────────────────

create table if not exists public.dops_groups (
  id uuid default gen_random_uuid() not null,
  bot_id uuid not null,
  chat_id text not null,
  title text,
  type text,
  created_at timestamp with time zone default now() not null,
  created_by text
);

create table if not exists public.dops_group_sends (
  id uuid default gen_random_uuid() not null,
  bot_id uuid not null,
  group_ids jsonb default '[]'::jsonb not null,
  message text,
  file_url text,
  file_type text,
  caption text,
  buttons jsonb default '[]'::jsonb,
  parse_mode text,
  status text default 'pending'::text not null,
  scheduled_at timestamp with time zone,
  sent_count integer default 0,
  failed_count integer default 0,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  created_by text,
  canceled_by text,
  is_recurring boolean default false not null,
  recurrence_type text,
  recurrence_time text,
  recurrence_days jsonb,
  recurrence_end_date timestamp with time zone,
  recurring_parent_id uuid
);

-- ── Moderação de grupos ────────────────────────────────────────────────────

create table if not exists public.dops_mod_bots (
  id uuid default gen_random_uuid() not null,
  token text not null,
  username text,
  name text,
  webhook_secret text not null,
  created_at timestamp with time zone default now() not null,
  created_by text
);

create table if not exists public.dops_mod_groups (
  id uuid default gen_random_uuid() not null,
  mod_bot_id uuid not null,
  chat_id text not null,
  title text,
  banned_words jsonb default '[]'::jsonb not null,
  notify_chat_id text,
  created_at timestamp with time zone default now() not null,
  created_by text,
  notify_chat_ids jsonb default '[]'::jsonb not null,
  auto_delete_messages boolean default false not null,
  auto_delete_words jsonb default '[]'::jsonb not null,
  monitoring_enabled boolean default true not null,
  delete_links boolean default false not null
);

create table if not exists public.dops_mod_flags (
  id uuid default gen_random_uuid() not null,
  group_id uuid not null,
  sender_user_id text,
  sender_username text,
  message_text text,
  matched_word text,
  message_id bigint,
  status text default 'pending'::text not null,
  resolved_by text,
  resolved_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  message_link text,
  auto_deleted boolean default false not null,
  telegram_notifications jsonb
);

-- Resumo diário permanente de banimentos (ver db/migrations/0002). Não é
-- purgado: o worker consolida dops_mod_flags aqui antes da retenção de 30 dias
-- apagar as flags, pra o histórico de banimento sobreviver a longo prazo.
-- total = nº de registros de banimento; origem = 'painel' | 'direto'.
create table if not exists public.dops_mod_ban_summary (
  dia        date    not null,
  motivo     text    not null,
  origem     text    not null,
  total      integer not null default 0,
  updated_at timestamp with time zone default now() not null
);

-- ── Placares dos minigames do DeskPet ──────────────────────────────────────

create table if not exists public.dops_pingpong_scores (
  operator_name text not null,
  best_score integer default 0 not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.dops_dodge_scores (
  id serial not null,
  operator_name text not null,
  best_score integer not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.dops_osu_scores (
  id serial not null,
  operator_name text not null,
  best_score integer not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table if not exists public.dops_sinuca_scores (
  id serial not null,
  operator_name text not null,
  best_score integer not null,
  updated_at timestamp with time zone default now() not null
);

-- ═══════════════════════════════════════════════════════════════════════════
-- CONSTRAINTS
-- ═══════════════════════════════════════════════════════════════════════════
--
-- A ordem aqui importa: TODAS as primary key e unique vêm antes de qualquer
-- foreign key. Uma FK só pode apontar para uma coluna que já tenha constraint
-- de unicidade, e as dependências entre as tabelas não são lineares (campanha
-- referencia template, agendamento referencia lista e template, etc.). Agrupar
-- por tabela quebra a criação num banco vazio.

-- ── Primary key e unique ───────────────────────────────────────────────────

alter table public.dops_bots add constraint dops_bots_pkey primary key (id);
alter table public.dops_bots add constraint dops_bots_token_key unique (token);

alter table public.dops_campaigns add constraint dops_campaigns_pkey primary key (id);

alter table public.dops_scheduled add constraint dops_scheduled_pkey primary key (id);
alter table public.dops_scheduled_leads add constraint dops_scheduled_leads_pkey primary key (id);

alter table public.dops_contacts add constraint dops_contacts_pkey primary key (id);
alter table public.dops_contacts add constraint dops_contacts_unique unique (user_id, workspace_id);

alter table public.dops_lists add constraint dops_lists_pkey primary key (id);
alter table public.dops_list_leads add constraint dops_list_leads_pkey primary key (id);

alter table public.dops_clicks add constraint dops_clicks_pkey primary key (id);
alter table public.dops_sent_messages add constraint dops_sent_messages_pkey primary key (id);

alter table public.dops_templates add constraint dops_templates_pkey primary key (id);

alter table public.dops_links add constraint dops_links_pkey primary key (id);
alter table public.dops_sheets add constraint dops_sheets_pkey primary key (id);

alter table public.dops_ab_tests add constraint dops_ab_tests_pkey primary key (id);
alter table public.dops_ab_test_leads add constraint dops_ab_test_leads_pkey primary key (id);

alter table public.dops_groups add constraint dops_groups_pkey primary key (id);
alter table public.dops_groups add constraint dops_groups_bot_id_chat_id_key unique (bot_id, chat_id);

alter table public.dops_group_sends add constraint dops_group_sends_pkey primary key (id);

alter table public.dops_mod_bots add constraint dops_mod_bots_pkey primary key (id);

alter table public.dops_mod_groups add constraint dops_mod_groups_pkey primary key (id);
alter table public.dops_mod_groups add constraint dops_mod_groups_mod_bot_id_chat_id_key
  unique (mod_bot_id, chat_id);

alter table public.dops_mod_flags add constraint dops_mod_flags_pkey primary key (id);

alter table public.dops_mod_ban_summary add constraint dops_mod_ban_summary_pkey primary key (dia, motivo, origem);

alter table public.dops_pingpong_scores add constraint dops_pingpong_scores_pkey primary key (operator_name);

alter table public.dops_dodge_scores add constraint dops_dodge_scores_pkey primary key (id);
alter table public.dops_dodge_scores add constraint dops_dodge_scores_operator_name_key unique (operator_name);

alter table public.dops_osu_scores add constraint dops_osu_scores_pkey primary key (id);
alter table public.dops_osu_scores add constraint dops_osu_scores_operator_name_key unique (operator_name);

alter table public.dops_sinuca_scores add constraint dops_sinuca_scores_pkey primary key (id);
alter table public.dops_sinuca_scores add constraint dops_sinuca_scores_operator_name_key unique (operator_name);

-- ── Foreign key ────────────────────────────────────────────────────────────

alter table public.dops_campaigns add constraint dops_campaigns_bot_id_fkey
  foreign key (bot_id) references dops_bots(id);
alter table public.dops_campaigns add constraint dops_campaigns_template_id_fkey
  foreign key (template_id) references dops_templates(id) on delete set null;

alter table public.dops_scheduled add constraint dops_scheduled_bot_id_fkey
  foreign key (bot_id) references dops_bots(id);
alter table public.dops_scheduled add constraint dops_scheduled_list_id_fkey
  foreign key (list_id) references dops_lists(id) on delete set null;
alter table public.dops_scheduled add constraint dops_scheduled_template_id_fkey
  foreign key (template_id) references dops_templates(id) on delete set null;

alter table public.dops_scheduled_leads add constraint dops_scheduled_leads_schedule_id_fkey
  foreign key (schedule_id) references dops_scheduled(id) on delete cascade;

alter table public.dops_lists add constraint dops_lists_bot_id_fkey
  foreign key (bot_id) references dops_bots(id) on delete set null;

alter table public.dops_list_leads add constraint dops_list_leads_list_id_fkey
  foreign key (list_id) references dops_lists(id) on delete cascade;

alter table public.dops_sent_messages add constraint dops_sent_messages_campaign_id_fkey
  foreign key (campaign_id) references dops_campaigns(id) on delete cascade;

alter table public.dops_templates add constraint dops_templates_bot_id_fkey
  foreign key (bot_id) references dops_bots(id) on delete set null;

alter table public.dops_links add constraint dops_links_bot_id_fkey
  foreign key (bot_id) references dops_bots(id) on delete cascade;

alter table public.dops_ab_test_leads add constraint dops_ab_test_leads_ab_test_id_fkey
  foreign key (ab_test_id) references dops_ab_tests(id) on delete cascade;

alter table public.dops_groups add constraint dops_groups_bot_id_fkey
  foreign key (bot_id) references dops_bots(id) on delete cascade;

alter table public.dops_group_sends add constraint dops_group_sends_bot_id_fkey
  foreign key (bot_id) references dops_bots(id) on delete cascade;

alter table public.dops_mod_groups add constraint dops_mod_groups_mod_bot_id_fkey
  foreign key (mod_bot_id) references dops_mod_bots(id) on delete cascade;

alter table public.dops_mod_flags add constraint dops_mod_flags_group_id_fkey
  foreign key (group_id) references dops_mod_groups(id) on delete cascade;

-- ── Check ──────────────────────────────────────────────────────────────────

alter table public.dops_campaigns add constraint dops_campaigns_status_check
  check ((status = any (array['running'::text, 'completed'::text, 'canceled'::text,
                             'failed'::text, 'paused'::text, 'interrupted'::text])));

-- ═══════════════════════════════════════════════════════════════════════════
-- ÍNDICES
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists idx_bots_workspace on public.dops_bots using btree (workspace_id);

create index if not exists idx_dops_campaigns_status on public.dops_campaigns using btree (status);
create index if not exists idx_dops_campaigns_created_status on public.dops_campaigns using btree (created_at, status);
create index if not exists idx_dops_campaigns_ab_test on public.dops_campaigns using btree (ab_test_id)
  where (ab_test_id is not null);

create index if not exists idx_dops_scheduled_status on public.dops_scheduled using btree (status);
create index if not exists idx_scheduled_campaign on public.dops_scheduled using btree (campaign_id);
create index if not exists idx_dops_scheduled_recurring_parent on public.dops_scheduled using btree (recurring_parent_id);
create index if not exists idx_dops_scheduled_leads_schedule on public.dops_scheduled_leads using btree (schedule_id, batch_index);

create index if not exists idx_contacts_workspace on public.dops_contacts using btree (workspace_id);
create index if not exists idx_contacts_user_id on public.dops_contacts using btree (user_id);
create index if not exists idx_contacts_status on public.dops_contacts using btree (workspace_id, status);
-- ATENÇÃO: idx_dops_contacts_workspace_status abaixo é DUPLICATA EXATA do
-- idx_contacts_status acima (mesma tabela, mesmas colunas, mesma ordem). Foi
-- criado por engano em 09/2026, achando que não havia índice composto. Está
-- aqui porque existe em produção; ver db/migrations/0001 para removê-lo.
create index if not exists idx_dops_contacts_workspace_status on public.dops_contacts using btree (workspace_id, status);

create index if not exists idx_list_leads_list_id on public.dops_list_leads using btree (list_id);
create index if not exists idx_list_leads_user_id on public.dops_list_leads using btree (list_id, user_id);

create index if not exists idx_dops_clicks_campaign on public.dops_clicks using btree (campaign_id);

create index if not exists idx_dops_sent_messages_campaign_id on public.dops_sent_messages using btree (campaign_id);
create index if not exists idx_dops_sent_messages_created_at on public.dops_sent_messages using btree (created_at);

create index if not exists idx_dops_ab_test_leads_lookup on public.dops_ab_test_leads using btree (ab_test_id, variant);

create index if not exists idx_dops_group_sends_status_scheduled on public.dops_group_sends using btree (status, scheduled_at);

create index if not exists idx_dops_mod_flags_status on public.dops_mod_flags using btree (status, created_at);
create index if not exists idx_dops_mod_flags_group_user_status on public.dops_mod_flags using btree (group_id, sender_user_id, status);

-- ═══════════════════════════════════════════════════════════════════════════
-- FUNÇÕES (RPC chamadas pelo cliente Supabase)
-- ═══════════════════════════════════════════════════════════════════════════

-- Total e únicos de clique de uma campanha
create or replace function public.get_campaign_click_totals(p_campaign_id text)
  returns table(total bigint, unique_contacts bigint)
  language sql
  stable
as $function$
  SELECT COUNT(*)::bigint, COUNT(DISTINCT contact_id)::bigint
  FROM dops_clicks
  WHERE campaign_id = p_campaign_id;
$function$;

-- Clique por botão da mensagem
create or replace function public.get_click_breakdown(p_campaign_id text)
  returns table(button_label text, total bigint, unique_contacts bigint)
  language sql
  stable
as $function$
  SELECT COALESCE(button_label, 'Botão não identificado') AS button_label,
         COUNT(*)::bigint AS total,
         COUNT(DISTINCT contact_id)::bigint AS unique_contacts
  FROM dops_clicks
  WHERE campaign_id = p_campaign_id
  GROUP BY COALESCE(button_label, 'Botão não identificado');
$function$;

-- Contagem de clique de várias campanhas de uma vez (evita N+1 nas listagens)
create or replace function public.get_click_counts_batch(campaign_ids text[])
  returns table(campaign_id text, total bigint, unique_contacts bigint)
  language sql
  stable
as $function$
  SELECT campaign_id, COUNT(*)::bigint AS total, COUNT(DISTINCT contact_id)::bigint AS unique_contacts
  FROM dops_clicks
  WHERE campaign_id = ANY(campaign_ids)
  GROUP BY campaign_id;
$function$;

-- Última ocorrência de cada série recorrente, com flag de "tem ocorrência ativa".
-- É o que alimenta a aba Saúde dos agendamentos. Agrega no banco de propósito:
-- trazer o histórico inteiro pro Node já causou incidente (ver
-- docs/runbook-agendamentos.md).
create or replace function public.get_schedule_series_latest()
  returns table(family_id uuid, id uuid, label text, bot_username text, status text,
                scheduled_at timestamp with time zone, recurrence_type text,
                recurrence_time text, recurrence_end_date date, has_active boolean)
  language sql
  stable
as $function$
  select distinct on (coalesce(d.recurring_parent_id, d.id))
    coalesce(d.recurring_parent_id, d.id) as family_id,
    d.id, d.label, d.bot_username, d.status, d.scheduled_at,
    d.recurrence_type, d.recurrence_time, d.recurrence_end_date,
    exists (
      select 1 from dops_scheduled a
      where coalesce(a.recurring_parent_id, a.id) = coalesce(d.recurring_parent_id, d.id)
        and a.status in ('pending', 'fetching_leads', 'running')
    ) as has_active
  from dops_scheduled d
  where d.is_recurring = true
  order by coalesce(d.recurring_parent_id, d.id), d.scheduled_at desc;
$function$;

-- Total histórico de mensagens enviadas (card do Dashboard)
create or replace function public.get_total_sent_completed()
  returns bigint
  language sql
  stable
as $function$
  SELECT COALESCE(SUM(sent), 0)::bigint
  FROM dops_campaigns
  WHERE status = 'completed';
$function$;

-- Contagem de contatos por status dentro de um workspace
create or replace function public.list_contact_statuses(p_workspace_id integer)
  returns table(status text, total bigint)
  language plpgsql
  set search_path to 'public'
as $function$
BEGIN
  RETURN QUERY
  SELECT c.status::text, COUNT(*)::bigint
  FROM dops_contacts c
  WHERE c.workspace_id = p_workspace_id
  GROUP BY c.status
  ORDER BY COUNT(*) DESC;
END;
$function$;

-- Devolve contatos 'bloqueado' ao status anterior após reengajamento bem-sucedido
create or replace function public.restore_contacts_from_blocked(p_user_ids bigint[], p_workspace_id integer)
  returns integer
  language plpgsql
  set search_path to 'public'
as $function$
DECLARE affected integer;
BEGIN
  UPDATE dops_contacts
  SET status = COALESCE(previous_status, 'frio'),
      previous_status = NULL,
      updated_at = NOW()
  WHERE workspace_id = p_workspace_id
    AND user_id = ANY(p_user_ids)
    AND status = 'bloqueado';
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$function$;

-- Upsert de contatos em lote. Preserva previous_status ao marcar alguém como
-- 'bloqueado', que é o que permite restaurar depois.
create or replace function public.upsert_contacts_safe(p_contacts jsonb)
  returns integer
  language plpgsql
  set search_path to 'public'
as $function$
DECLARE
  inserted integer := 0;
  rec jsonb;
  new_status text;
BEGIN
  FOR rec IN SELECT * FROM jsonb_array_elements(p_contacts)
  LOOP
    new_status := NULLIF(LOWER(TRIM(rec->>'status')), '');

    INSERT INTO dops_contacts (user_id, workspace_id, first_name, status)
    VALUES (
      (rec->>'user_id')::bigint,
      (rec->>'workspace_id')::integer,
      NULLIF(TRIM(rec->>'first_name'), ''),
      COALESCE(new_status, 'frio')
    )
    ON CONFLICT (user_id, workspace_id) DO UPDATE SET
      previous_status = CASE
                           WHEN new_status = 'bloqueado' AND dops_contacts.status != 'bloqueado'
                           THEN dops_contacts.status
                           ELSE dops_contacts.previous_status
                         END,
      status = CASE WHEN new_status IS NOT NULL THEN new_status ELSE dops_contacts.status END,
      updated_at = NOW();

    inserted := inserted + 1;
  END LOOP;
  RETURN inserted;
END;
$function$;

commit;
