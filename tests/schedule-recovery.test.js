// tests/schedule-recovery.test.js
//
// Consolida os testes escritos ad-hoc durante a investigação de 2026-07-28/29
// dos agendamentos recorrentes que paravam sem gerar a próxima ocorrência.
// Cada bloco cobre um bug real encontrado em produção — sem esses testes
// fixados aqui, uma mudança futura pode reintroduzir qualquer um deles sem
// que nada acuse.
//
// shared/supabase.js é CommonJS e faz `require("@supabase/supabase-js")` no
// topo do arquivo — o `vi.mock` do Vitest não intercepta esse require
// transitivo (o arquivo é carregado pelo SSR loader do Vite, não pelo require
// nativo do Node), então usamos a mesma técnica que já funcionava nos scripts
// de investigação: interceptar `Module._resolveFilename` do Node e redirecionar
// '@supabase/supabase-js' pra um módulo fake escrito num arquivo temporário.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import NodeModule from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// Fake client genérico do Supabase — cobre os métodos de query builder usados
// pelas funções de agendamento/campanha em shared/supabase.js (eq/in/or/neq/gt/
// order/limit/maybeSingle/single/update/insert/delete/rpc). `tables` é um mapa
// { nomeDaTabela: arrayDeLinhas }, mutado in-place pelos updates/inserts —
// então os testes podem inspecionar o estado depois de chamar a função testada.
function makeFakeClient(tables, rpcHandlers = {}) {
  return {
    rpc(name) {
      const handler = rpcHandlers[name];
      if (!handler) return Promise.resolve({ data: null, error: { code: "42883", message: `function ${name} does not exist` } });
      return Promise.resolve(handler());
    },
    from(table) {
      const rows = tables[table] || (tables[table] = []);
      let filters = [];
      let orderCol = null, orderAsc = true, limitN = null;
      let updateObj = null, insertObj = null, isDelete = false;
      let wantsCount = false;

      const b = {
        select(_cols, opts) { if (opts?.count === "exact") wantsCount = true; return b; },
        eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
        in(col, vals) { filters.push((r) => vals.includes(r[col])); return b; },
        neq(col, val) { filters.push((r) => String(r[col]) !== String(val)); return b; },
        gt(col, val) { filters.push((r) => new Date(r[col]) > new Date(val)); return b; },
        not() { return b; },
        or(expr) {
          filters.push((r) => expr.split(",").some((clause) => {
            const [col, , val] = clause.split(".");
            return String(r[col]) === val;
          }));
          return b;
        },
        order(col, opts) { orderCol = col; orderAsc = !opts || opts.ascending !== false; return b; },
        limit(n) { limitN = n; return b; },
        update(obj) { updateObj = obj; return b; },
        delete() { isDelete = true; return b; },
        insert(obj) { insertObj = obj; return b; },
        maybeSingle() { return exec().then((r) => ({ data: r.data[0] || null, error: r.error })); },
        single() { return exec().then((r) => ({ data: r.data[0] || null, error: r.error })); },
        then(resolve, reject) { return exec().then(resolve, reject); },
      };

      function exec() {
        if (insertObj) {
          const newRow = { ...insertObj };
          rows.push(newRow);
          return Promise.resolve({ data: [newRow], error: null });
        }
        let data = rows.filter((r) => filters.every((f) => f(r)));
        if (orderCol) {
          data = [...data].sort((a, c) => {
            const av = new Date(a[orderCol]).getTime();
            const cv = new Date(c[orderCol]).getTime();
            return orderAsc ? av - cv : cv - av;
          });
        }
        if (limitN != null) data = data.slice(0, limitN);
        if (updateObj) {
          data.forEach((r) => Object.assign(r, updateObj));
          return Promise.resolve({ data, error: null });
        }
        if (isDelete) {
          for (const r of data) {
            const idx = rows.indexOf(r);
            if (idx >= 0) rows.splice(idx, 1);
          }
          return Promise.resolve({ data, error: null });
        }
        return Promise.resolve({ data, error: null, count: wantsCount ? data.length : undefined });
      }
      return b;
    },
  };
}

let origResolve = null;
let tmpFile = null;

function loadDbWith(tables, rpcHandlers = {}) {
  global.__TEST_FAKE_CLIENT__ = makeFakeClient(tables, rpcHandlers);
  const dbPath = require.resolve("../shared/supabase.js");
  delete require.cache[dbPath];
  return require("../shared/supabase.js");
}

beforeEach(() => {
  process.env.SUPABASE_URL = "https://exemplo.supabase.co";
  process.env.SUPABASE_SERVICE_KEY = "chave-fake-de-teste";

  tmpFile = path.join(os.tmpdir(), `fake-supabase-js-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`);
  fs.writeFileSync(tmpFile, "module.exports = { createClient: () => global.__TEST_FAKE_CLIENT__ };");

  origResolve = NodeModule._resolveFilename;
  NodeModule._resolveFilename = function (request, ...args) {
    if (request === "@supabase/supabase-js") return tmpFile;
    return origResolve.call(this, request, ...args);
  };
});

afterEach(() => {
  NodeModule._resolveFilename = origResolve;
  if (tmpFile && fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_KEY;
  delete process.env.SCHEDULE_LIMIT;
  delete global.__TEST_FAKE_CLIENT__;
  const dbPath = require.resolve("../shared/supabase.js");
  delete require.cache[dbPath];
});

describe("getScheduleSeriesHealth — agregação via RPC não sofre corte de linhas do Postgrest", () => {
  it("todas as famílias aparecem 'ativa' mesmo com o histórico somando muito mais que o antigo limit(5000)", () => {
    // 24 séries diárias desde janeiro somam >5000 linhas is_recurring sozinhas —
    // era exatamente esse volume que fazia o limit(5000) client-side (fix
    // anterior a este) voltar a cortar as ocorrências pending reais.
    const now = Date.now();
    const rows = [];
    for (let s = 0; s < 24; s++) {
      const famId = `fam-${s}-root`;
      let cursor = new Date("2026-01-01T00:00:00.000Z").getTime();
      let i = 0;
      while (cursor < now) {
        rows.push({
          id: i === 0 ? famId : `${famId}-${i}`,
          recurring_parent_id: i === 0 ? null : famId,
          label: `Série ${s}`, bot_username: "bot", status: "done",
          scheduled_at: new Date(cursor).toISOString(),
          recurrence_type: "daily", recurrence_time: "10:00", recurrence_end_date: null,
        });
        cursor += 86400000; i++;
      }
      rows.push({
        id: `${famId}-pending`, recurring_parent_id: famId,
        label: `Série ${s}`, bot_username: "bot", status: "pending",
        scheduled_at: new Date(now + 2 * 86400000).toISOString(),
        recurrence_type: "daily", recurrence_time: "10:00", recurrence_end_date: null,
      });
    }
    expect(rows.length).toBeGreaterThan(5000);

    const rpcHandlers = {
      get_schedule_series_latest: () => {
        const byFamily = new Map();
        for (const r of rows) {
          const fam = r.recurring_parent_id || r.id;
          if (!byFamily.has(fam)) byFamily.set(fam, []);
          byFamily.get(fam).push(r);
        }
        const ACTIVE = new Set(["pending", "fetching_leads", "running"]);
        const data = [...byFamily.entries()].map(([fam, list]) => {
          const latest = [...list].sort((a, c) => new Date(c.scheduled_at) - new Date(a.scheduled_at))[0];
          return {
            family_id: fam, label: latest.label, bot_username: latest.bot_username,
            status: latest.status, scheduled_at: latest.scheduled_at,
            recurrence_type: latest.recurrence_type, recurrence_time: latest.recurrence_time,
            recurrence_end_date: latest.recurrence_end_date,
            has_active: list.some((r) => ACTIVE.has(r.status)),
          };
        });
        return { data, error: null };
      },
    };

    return loadDbWith({}, rpcHandlers).getScheduleSeriesHealth().then((series) => {
      expect(series.length).toBe(24);
      expect(series.every((s) => s.health === "ativa")).toBe(true);
    });
  });

  it("cai no fallback client-side quando a RPC ainda não existe no banco (42883)", () => {
    const rows = [
      { id: UUID(1), recurring_parent_id: null, label: "Ativa", bot_username: "bot", status: "pending",
        scheduled_at: new Date(Date.now() + 86400000).toISOString(), recurrence_type: "daily",
        recurrence_time: "10:00", recurrence_end_date: null, is_recurring: true },
    ];
    return loadDbWith({ dops_scheduled: rows }).getScheduleSeriesHealth().then((series) => {
      expect(series.length).toBe(1);
      expect(series[0].health).toBe("ativa");
    });
  });
});

describe("resumeScheduleSeries — botão 'Reagendar agora'", () => {
  it("religa uma série parada com sucesso", () => {
    const rows = [{
      id: UUID(1), recurring_parent_id: null, bot_id: "b1", bot_token: "t", bot_username: "bot",
      label: "X", type: "text", message: "oi", file_type: "text", buttons: [],
      leads_count: 10, rate_per_sec: 5, status: "done",
      scheduled_at: new Date(Date.now() - 5 * 86400000).toISOString(),
      is_recurring: true, recurrence_type: "daily", recurrence_time: "10:00",
      recurrence_days: null, recurrence_end_date: null, campaign_id: null, track_clicks: false,
    }];
    return loadDbWith({ dops_scheduled: rows, dops_scheduled_leads: [] }).resumeScheduleSeries(UUID(1)).then((r) => {
      expect(r.ok).toBe(true);
      expect(r.scheduled.status).toBe("pending");
    });
  });

  it("recusa reagendar série cancelada explicitamente", () => {
    const rows = [{ id: UUID(2), recurring_parent_id: null, status: "canceled", is_recurring: true, scheduled_at: new Date().toISOString() }];
    return loadDbWith({ dops_scheduled: rows }).resumeScheduleSeries(UUID(2)).then((r) => {
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/cancelada/);
    });
  });

  it("recusa ID inválido sem consultar o banco", () => {
    return loadDbWith({ dops_scheduled: [] }).resumeScheduleSeries("nao-e-uuid").then((r) => {
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/inválido/);
    });
  });
});

describe("dismissScheduleSeries — botão 'Descartar'", () => {
  it("descarta uma série parada, marcando a última ocorrência como cancelada", () => {
    const rows = [{
      id: UUID(3), recurring_parent_id: null, status: "done", is_recurring: true,
      scheduled_at: new Date(Date.now() - 86400000).toISOString(), updated_at: new Date().toISOString(),
    }];
    const db = loadDbWith({ dops_scheduled: rows, dops_scheduled_leads: [] });
    return db.dismissScheduleSeries(UUID(3), "Operador Teste").then((r) => {
      expect(r.ok).toBe(true);
      expect(rows[0].status).toBe("canceled");
    });
  });

  it("recusa descartar série ativa", () => {
    const rows = [{ id: UUID(4), recurring_parent_id: null, status: "pending", is_recurring: true, scheduled_at: new Date().toISOString() }];
    return loadDbWith({ dops_scheduled: rows }).dismissScheduleSeries(UUID(4)).then((r) => {
      expect(r.ok).toBe(false);
    });
  });
});

describe("rescheduleIfRecurring — não é mais bloqueado pelo SCHEDULE_LIMIT (bug 2026-07-29)", () => {
  it("reagenda normalmente mesmo com o total de agendamentos ativos acima do SCHEDULE_LIMIT manual", () => {
    process.env.SCHEDULE_LIMIT = "20";
    const now = Date.now();
    const rows = [];
    for (let i = 0; i < 23; i++) {
      rows.push({
        id: UUID(i), recurring_parent_id: null, bot_id: "b1", bot_token: "t", bot_username: "bot",
        label: `Serie ${i}`, type: "text", message: "oi", file_type: "text", buttons: [],
        leads_count: 10, rate_per_sec: 5, status: "pending",
        scheduled_at: new Date(now + 86400000).toISOString(), is_recurring: true,
        recurrence_type: "daily", recurrence_time: "10:00", recurrence_days: null,
        recurrence_end_date: null, campaign_id: null, track_clicks: false,
      });
    }
    rows.push({
      id: UUID(23), recurring_parent_id: null, bot_id: "b1", bot_token: "t", bot_username: "bot",
      label: "Serie 23", type: "text", message: "oi", file_type: "text", buttons: [],
      leads_count: 10, rate_per_sec: 5, status: "done",
      scheduled_at: new Date(now - 3600000).toISOString(), is_recurring: true,
      recurrence_type: "daily", recurrence_time: "10:00", recurrence_days: null,
      recurrence_end_date: null, campaign_id: "camp-x", track_clicks: false,
    });

    return loadDbWith({ dops_scheduled: rows }).rescheduleIfRecurring("camp-x").then((next) => {
      expect(next).not.toBeNull();
      expect(next.status).toBe("pending");
    });
  });
});

describe("finalizeScheduled — fallback não confunde mais séries de bots diferentes (bug 2026-07-29)", () => {
  it("quando duas séries de bots diferentes estão rodando ao mesmo tempo e uma não tem campaign_id gravado, o fallback acerta o bot certo", () => {
    const now = Date.now();
    const scheduledRows = [
      { id: UUID(1), bot_id: "bot-A", label: "Série Bot A", status: "running", campaign_id: null, updated_at: new Date(now - 5000).toISOString() },
      { id: UUID(2), bot_id: "bot-B", label: "Série Bot B", status: "running", campaign_id: "c2", updated_at: new Date(now - 1000).toISOString() },
    ];
    const campaignRows = [
      { id: "c1", bot_id: "bot-A" },
      { id: "c2", bot_id: "bot-B" },
    ];
    const db = loadDbWith({ dops_scheduled: scheduledRows, dops_campaigns: campaignRows, dops_scheduled_leads: [] });

    return db.finalizeScheduled("c1", "completed").then(() => {
      const botA = scheduledRows.find((r) => r.id === UUID(1));
      const botB = scheduledRows.find((r) => r.id === UUID(2));
      expect(botA.status).toBe("done");
      expect(botA.campaign_id).toBe("c1");
      // A série do outro bot não pode ser tocada — era exatamente isso que
      // quebrava antes (fallback pegava "a running mais recente do banco
      // inteiro", sem filtrar por bot).
      expect(botB.status).toBe("running");
      expect(botB.campaign_id).toBe("c2");
    });
  });

  it("não mexe em nada quando a linha existe com o campaign_id certo mas status inesperado", () => {
    const scheduledRows = [{ id: "sc1", bot_id: "bot-A", label: "X", status: "done", campaign_id: "c1", updated_at: new Date().toISOString() }];
    const db = loadDbWith({ dops_scheduled: scheduledRows, dops_campaigns: [] });
    return db.finalizeScheduled("c1", "completed").then(() => {
      expect(scheduledRows[0].status).toBe("done"); // inalterado
    });
  });
});

describe("finalizeScheduled — não espera a limpeza de dops_scheduled_leads terminar (bug 2026-08, falso 'parada' em base grande)", () => {
  // Cliente dedicado (não o makeFakeClient genérico, que resolve delete()
  // na hora) — simula uma exclusão de dops_scheduled_leads LENTA, do jeito
  // que uma base de dezenas/centenas de milhares de leads seria de verdade.
  // O que se prova aqui: finalizeScheduled RETORNA antes dessa exclusão
  // terminar — é exatamente essa demora que, antes do fix, atrasava
  // rescheduleAfterCampaignEnd (que cria a próxima ocorrência da série) e
  // deixava a série sem nenhuma ocorrência ativa por segundos/minutos à
  // toa, aparecendo como "parada" na Saúde por engano.
  function makeSlowDeleteClient(scheduledRows, onDeleteSettled) {
    return {
      from(table) {
        if (table === "dops_scheduled_leads") {
          return {
            delete() { return this; },
            eq(_col, _val) {
              return new Promise((resolve) => {
                setTimeout(() => {
                  onDeleteSettled();
                  resolve({ data: [], error: null });
                }, 40);
              });
            },
          };
        }
        // dops_scheduled — só o suficiente pro caminho normal de finalizeScheduled
        const rows = scheduledRows;
        let filters = [];
        let updateObj = null;
        const b = {
          select() { return b; },
          eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
          in(col, vals) { filters.push((r) => vals.includes(r[col])); return b; },
          update(obj) { updateObj = obj; return b; },
          maybeSingle() {
            const data = rows.filter((r) => filters.every((f) => f(r)));
            return Promise.resolve({ data: data[0] || null, error: null });
          },
          then(resolve) {
            const data = rows.filter((r) => filters.every((f) => f(r)));
            if (updateObj) data.forEach((r) => Object.assign(r, updateObj));
            return resolve({ data, error: null });
          },
        };
        return b;
      },
    };
  }

  it("finalizeScheduled retorna antes da exclusão de dops_scheduled_leads terminar", async () => {
    const scheduledRows = [{ id: "sc1", status: "running", campaign_id: "c1" }];
    let deleteSettled = false;
    global.__TEST_FAKE_CLIENT__ = makeSlowDeleteClient(scheduledRows, () => { deleteSettled = true; });
    const dbPath = require.resolve("../shared/supabase.js");
    delete require.cache[dbPath];
    const db = require("../shared/supabase.js");

    await db.finalizeScheduled("c1", "completed");

    // O status já mudou (isso é rápido, uma UPDATE só) — mas a exclusão
    // lenta ainda não terminou nesse ponto, provando que finalizeScheduled
    // não ficou esperando por ela.
    expect(scheduledRows[0].status).toBe("done");
    expect(deleteSettled).toBe(false);

    await new Promise((r) => setTimeout(r, 60));
    expect(deleteSettled).toBe(true); // a exclusão realmente aconteceu, só que depois
  });
});
