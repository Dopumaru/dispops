-- 0002_mod_ban_summary.sql
--
-- Resumo diário permanente de banimentos de moderação.
--
-- Por quê: dops_mod_flags é purgada aos 30 dias (MOD_FLAGS_RETENTION_DAYS), então
-- relatório de banimento só alcança ~1 mês pra trás. Esta tabela guarda o total
-- por dia/motivo/origem e NÃO é purgada — o worker consolida uma janela curta
-- (bem menor que a retenção) a cada ciclo de purge, então cada dia é gravado
-- aqui enquanto suas flags ainda existem, e nunca mais é tocado depois.
--
-- `total` = número de REGISTROS de banimento (flags com status 'banned'), não de
-- pessoas distintas: uma pessoa com várias mensagens flagradas e banida conta
-- mais de uma vez (mesma semântica dos relatórios em cima de dops_mod_flags).
-- `origem` = 'painel' (banido pelo operador na tela) ou 'direto' (banido direto
-- no Telegram, registrado por api/server.js:handleModerationChatMemberUpdate).
--
-- Seguro rodar mais de uma vez (idempotente): create table if not exists.

create table if not exists public.dops_mod_ban_summary (
  dia        date    not null,
  motivo     text    not null,
  origem     text    not null,
  total      integer not null default 0,
  updated_at timestamp with time zone default now() not null,
  constraint dops_mod_ban_summary_pkey primary key (dia, motivo, origem)
);
