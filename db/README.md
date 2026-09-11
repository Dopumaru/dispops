# Schema do banco

Até 09/2026 o schema existia apenas dentro do Supabase: nenhum arquivo no
repositório descrevia as tabelas, e não havia como recriar o banco do zero nem
saber o que mudou e quando. Esta pasta resolve isso.

## O que tem aqui

| Arquivo | Para que serve |
|---|---|
| `schema.sql` | Retrato completo do estado atual. É o que se roda num banco vazio para reproduzir a estrutura inteira. |
| `migrations/` | Uma alteração por arquivo, numeradas em ordem de aplicação. |

## Criando um ambiente novo

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/schema.sql
```

O `schema.sql` é idempotente nas tabelas, índices e funções (`create ... if not
exists` / `create or replace`), mas **não** nas constraints — rodar duas vezes
no mesmo banco falha ao tentar recriá-las. Ele foi feito para banco vazio.

Depois disso, aplique as migrations de `migrations/` que ainda não estiverem
refletidas no `schema.sql`.

## Alterando o schema

O banco de produção é o Supabase, e as alterações continuam sendo aplicadas à
mão pelo SQL Editor. O que muda é que agora elas ficam registradas:

1. Escreva a alteração em `db/migrations/NNNN_descricao_curta.sql`, com o número
   seguinte ao da última (`0001`, `0002`, ...).
2. Aplique no Supabase pelo SQL Editor.
3. Atualize o `schema.sql` com a mesma mudança, ou regenere ele por inteiro (ver
   abaixo).
4. Suba código e migration no mesmo PR.

**A ordem importa**: aplique a alteração no banco **antes** de subir o código que
depende dela. Enquanto os dois estiverem fora de sincronia, `shared/supabase.js`
tem tratamento para o erro `42703` (coluna inexistente) em vários pontos, que
degrada a consulta em vez de derrubar a tela — mas isso é rede de segurança, não
o caminho normal.

## Regenerando o `schema.sql`

Rode no SQL Editor do Supabase e substitua o conteúdo do arquivo pela coluna
`ddl` devolvida:

```sql
with tabelas as (
  select 1 as ordem, c.relname as obj,
    'create table if not exists public.' || c.relname || E' (\n  ' ||
    string_agg(
      a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod)
      || coalesce(' default ' || pg_get_expr(ad.adbin, ad.adrelid), '')
      || case when a.attnotnull then ' not null' else '' end,
      E',\n  ' order by a.attnum
    ) || E'\n);' as ddl
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef ad on ad.adrelid = c.oid and ad.adnum = a.attnum
  where n.nspname = 'public' and c.relkind = 'r' and c.relname ~ '^dops_'
  group by c.relname
),
constraints as (
  select 2 as ordem, conrelid::regclass::text as obj,
    'alter table public.' || conrelid::regclass::text
    || ' add constraint ' || conname || ' ' || pg_get_constraintdef(oid) || ';' as ddl
  from pg_constraint
  where connamespace = 'public'::regnamespace and conrelid::regclass::text ~ '^dops_'
),
indices as (
  select 3 as ordem, tablename as obj, indexdef || ';' as ddl
  from pg_indexes
  where schemaname = 'public' and tablename ~ '^dops_'
    and indexname not in (
      select conname from pg_constraint where connamespace = 'public'::regnamespace
    )
),
funcoes as (
  select 4 as ordem, p.proname as obj, pg_get_functiondef(p.oid) || ';' as ddl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
    and p.proname in (
      'get_campaign_click_totals','get_click_breakdown','get_click_counts_batch',
      'get_schedule_series_latest','get_total_sent_completed','list_contact_statuses',
      'restore_contacts_from_blocked','upsert_contacts_safe'
    )
)
select ddl from (
  select * from tabelas
  union all select * from constraints
  union all select * from indices
  union all select * from funcoes
) t
order by ordem, obj;
```

É só leitura de catálogo, não altera nada. O SQL Editor do Supabase mostra um
aviso de "query creates a table without enabling RLS" — é falso positivo: o
detector encontra a expressão `create table` dentro de uma *string* sendo
montada. Pode rodar com "Run without RLS".

Duas coisas precisam de ajuste manual no resultado bruto, e é por isso que o
`schema.sql` não é cópia literal da saída:

1. **Ordem das constraints.** A query devolve agrupado por tabela, mas as
   dependências entre tabelas não são lineares. Se as FK não vierem todas depois
   de todas as PK/unique, a criação falha num banco vazio (ex.: a FK de
   `dops_campaigns` aponta para `dops_templates`, cuja PK só apareceria depois).
2. **Colunas serial.** A query renderiza `bigint default nextval('..._id_seq')`,
   que num banco vazio falha porque a sequence ainda não existe. No `schema.sql`
   elas viram `bigserial` / `serial`, que produz exatamente o mesmo resultado
   final (mesmo tipo, mesmo nome de sequence) e cria a sequence junto.

## Escopo

**Só objetos com prefixo `dops_`.** O banco de produção é compartilhado com
outro sistema da empresa, que tem tabelas próprias (`ht_contacts`, `campaigns`,
`scheduled_campaigns`). Elas não pertencem a este repositório e ficam
deliberadamente de fora — inclusive na query de regeneração, que filtra por
`~ '^dops_'`. Ver `docs/runbook-infra-incidentes.md`.

**Não coberto**: políticas de RLS, grants por role e os dados. Um banco criado a
partir do `schema.sql` tem a estrutura completa, mas não as permissões.

## Verificação

O `schema.sql` foi validado rodando num PostgreSQL 16 limpo: criação sem erro,
contagem de objetos conferida contra produção (23 tabelas, 8 funções) e teste
funcional das RPC, incluindo o ciclo de bloqueio e restauração de contato e o
cascade de foreign key.

Para repetir a validação numa máquina com Postgres disponível:

```bash
createdb dispops_check
psql -d dispops_check -v ON_ERROR_STOP=1 -f db/schema.sql
```

## Quirks encontrados ao versionar

Coisas que apareceram quando o schema foi extraído pela primeira vez. Nenhuma
quebra nada hoje, mas vale saber que existem:

- **Colunas mortas em `dops_bots`**: `ai_persona`, `ai_knowledge` e
  `ai_max_paragraphs` sobraram da geração de copy por IA, removida do código em
  09/2026. Continuam no banco porque remover coluna é irreversível, e ninguém
  precisou do espaço. Nenhuma linha do sistema lê ou escreve nelas.
- **Índice duplicado em `dops_contacts`**: `idx_contacts_status` e
  `idx_dops_contacts_workspace_status` são idênticos (mesmas colunas, mesma
  ordem). Ver `migrations/0001_remove_indice_duplicado.sql`.
- **`workspace_id` é `bigint` na tabela, mas `integer` nos parâmetros** de
  `list_contact_statuses`, `restore_contacts_from_blocked` e
  `upsert_contacts_safe`. Funciona porque os workspace_id reais são da ordem de
  centenas de milhares, bem dentro do limite de `integer` (~2,1 bilhões). Só
  viraria problema se algum dia aparecer um id acima disso.
