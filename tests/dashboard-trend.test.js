// tests/dashboard-trend.test.js — getDailyTrend() alimenta o sparkline dos
// cards do Dashboard (ver frontend/src/components/Sparkline.jsx). Cobre a
// agregação por dia e a exclusão de campanhas de reengajamento.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import NodeModule from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

function makeFakeClient(rows) {
  return {
    from() {
      let filters = [];
      const b = {
        select() { return b; },
        gte(col, val) { filters.push((r) => new Date(r[col]) >= new Date(val)); return b; },
        limit() { return b; },
        then(resolve, reject) {
          const data = rows.filter((r) => filters.every((f) => f(r)));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return b;
    },
  };
}

let origResolve = null;
let tmpFile = null;

function loadDbWith(rows) {
  global.__TEST_FAKE_CLIENT__ = makeFakeClient(rows);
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
  delete global.__TEST_FAKE_CLIENT__;
  const dbPath = require.resolve("../shared/supabase.js");
  delete require.cache[dbPath];
});

describe("getDailyTrend", () => {
  it("agrega sent/failed por dia, preenchendo dias sem campanha com zero", () => {
    const now = Date.now();
    const rows = [
      { created_at: new Date(now).toISOString(), sent: 100, failed: 2, is_reengage: false },
      { created_at: new Date(now - 86400000).toISOString(), sent: 50, failed: 1, is_reengage: false },
      { created_at: new Date(now - 86400000).toISOString(), sent: 30, failed: 0, is_reengage: false },
    ];
    const db = loadDbWith(rows);
    return db.getDailyTrend(7).then((trend) => {
      expect(trend.length).toBe(7);
      expect(trend[6].sent).toBe(100); // hoje
      expect(trend[5].sent).toBe(80);  // ontem, soma de 2 campanhas
      expect(trend[5].failed).toBe(1);
      expect(trend[0].sent).toBe(0);   // dia sem campanha nenhuma
    });
  });

  it("exclui campanhas de reengajamento da soma", () => {
    const now = Date.now();
    const rows = [
      { created_at: new Date(now).toISOString(), sent: 10, failed: 0, is_reengage: false },
      { created_at: new Date(now).toISOString(), sent: 9999, failed: 9999, is_reengage: true },
    ];
    const db = loadDbWith(rows);
    return db.getDailyTrend(7).then((trend) => {
      expect(trend[6].sent).toBe(10);
      expect(trend[6].failed).toBe(0);
    });
  });
});
