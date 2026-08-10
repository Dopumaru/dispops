// tests/sent-messages.test.js — cobre o rastro de (chat_id, message_id) por
// campanha, que dá base pro botão "Apagar mensagens dessa campanha".
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import NodeModule from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

function makeFakeClient(tables, { missingTable = false } = {}) {
  return {
    from(table) {
      const rows = tables[table] || (tables[table] = []);
      let filters = [];
      let limitN = null;
      let insertObj = null;
      let updateObj = null;
      let isDelete = false;

      const b = {
        select() { return b; },
        eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
        in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
        lt(col, val) { filters.push((r) => new Date(r[col]) < new Date(val)); return b; },
        limit(n) { limitN = n; return b; },
        insert(obj) { insertObj = obj; return b; },
        update(obj) { updateObj = obj; return b; },
        delete() { isDelete = true; return b; },
        then(resolve, reject) { return exec().then(resolve, reject); },
      };

      function exec() {
        if (missingTable && (table === "dops_sent_messages" || table === "dops_campaigns")) {
          return Promise.resolve({ data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } });
        }
        if (insertObj) {
          const arr = Array.isArray(insertObj) ? insertObj : [insertObj];
          const inserted = arr.map((r, i) => ({ id: `row-${rows.length + i}`, ...r }));
          rows.push(...inserted);
          return Promise.resolve({ data: inserted, error: null });
        }
        let data = rows.filter((r) => filters.every((f) => f(r)));
        if (updateObj) {
          for (const r of data) Object.assign(r, updateObj);
          return Promise.resolve({ data, error: null });
        }
        if (limitN != null) data = data.slice(0, limitN);
        if (isDelete) {
          for (const r of data) {
            const idx = rows.indexOf(r);
            if (idx >= 0) rows.splice(idx, 1);
          }
          return Promise.resolve({ data, error: null });
        }
        return Promise.resolve({ data, error: null });
      }
      return b;
    },
  };
}

let origResolve = null;
let tmpFile = null;

function loadDbWith(tables, opts) {
  global.__TEST_FAKE_CLIENT__ = makeFakeClient(tables, opts);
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

describe("insertSentMessages / getSentMessages", () => {
  it("grava e depois lê as mensagens de uma campanha", () => {
    const db = loadDbWith({});
    return db.insertSentMessages("camp-1", [
      { chatId: 111, messageId: 501 },
      { chatId: 222, messageId: 502 },
    ]).then((n) => {
      expect(n).toBe(2);
      return db.getSentMessages("camp-1");
    }).then((rows) => {
      expect(rows.length).toBe(2);
      expect(rows.map((r) => r.chat_id).sort()).toEqual(["111", "222"]);
      expect(rows.map((r) => r.message_id).sort()).toEqual([501, 502]);
    });
  });

  it("getSentMessages só retorna registros da campanha pedida", () => {
    const db = loadDbWith({});
    return db.insertSentMessages("camp-A", [{ chatId: 1, messageId: 10 }])
      .then(() => db.insertSentMessages("camp-B", [{ chatId: 2, messageId: 20 }]))
      .then(() => db.getSentMessages("camp-A"))
      .then((rows) => {
        expect(rows.length).toBe(1);
        expect(rows[0].chat_id).toBe("1");
      });
  });

  it("insertSentMessages não quebra se a tabela ainda não existir (42P01)", () => {
    const db = loadDbWith({}, { missingTable: true });
    return db.insertSentMessages("camp-1", [{ chatId: 1, messageId: 10 }]).then((n) => {
      expect(n).toBe(0);
    });
  });

  it("getSentMessages retorna lista vazia se a tabela ainda não existir", () => {
    const db = loadDbWith({}, { missingTable: true });
    return db.getSentMessages("camp-1").then((rows) => {
      expect(rows).toEqual([]);
    });
  });

  it("insertSentMessages com lista vazia não faz nada", () => {
    const db = loadDbWith({});
    return db.insertSentMessages("camp-1", []).then((n) => {
      expect(n).toBe(0);
    });
  });
});

describe("deleteSentMessagesForCampaign", () => {
  it("remove só os registros da campanha indicada e devolve a contagem", () => {
    const db = loadDbWith({});
    return db.insertSentMessages("camp-A", [{ chatId: 1, messageId: 10 }, { chatId: 2, messageId: 20 }])
      .then(() => db.insertSentMessages("camp-B", [{ chatId: 3, messageId: 30 }]))
      .then(() => db.deleteSentMessagesForCampaign("camp-A"))
      .then((n) => {
        expect(n).toBe(2);
        return Promise.all([db.getSentMessages("camp-A"), db.getSentMessages("camp-B")]);
      })
      .then(([a, b]) => {
        expect(a.length).toBe(0);
        expect(b.length).toBe(1);
      });
  });

  it("não quebra se a tabela ainda não existir (42P01)", () => {
    const db = loadDbWith({}, { missingTable: true });
    return db.deleteSentMessagesForCampaign("camp-1").then((n) => {
      expect(n).toBe(0);
    });
  });
});

describe("purgeOldSentMessages", () => {
  it("remove só os registros mais antigos que a janela de retenção", () => {
    const now = Date.now();
    const rows = [
      { id: "old-1", campaign_id: "camp-A", chat_id: "1", message_id: 10, created_at: new Date(now - 40 * 86400000).toISOString() },
      { id: "recent-1", campaign_id: "camp-B", chat_id: "2", message_id: 20, created_at: new Date(now - 1 * 86400000).toISOString() },
    ];
    const db = loadDbWith({ dops_sent_messages: rows });
    return db.purgeOldSentMessages(30).then((deleted) => {
      expect(deleted).toBe(1);
      return db.getSentMessages("camp-B");
    }).then((remaining) => {
      expect(remaining.length).toBe(1);
    });
  });

  it("não quebra se a tabela ainda não existir (42P01)", () => {
    const db = loadDbWith({}, { missingTable: true });
    return db.purgeOldSentMessages(30).then((deleted) => {
      expect(deleted).toBe(0);
    });
  });
});

describe("markMessagesDeleted", () => {
  it("grava data, contadores e quem apagou na campanha", () => {
    const campaigns = [{ id: "camp-1", status: "completed" }];
    const db = loadDbWith({ dops_campaigns: campaigns });
    return db.markMessagesDeleted("camp-1", { deletedCount: 3, failedCount: 1, deletedBy: "teste" }).then(() => {
      const row = campaigns.find((c) => c.id === "camp-1");
      expect(row.messages_deleted_count).toBe(3);
      expect(row.messages_delete_failed_count).toBe(1);
      expect(row.messages_deleted_by).toBe("teste");
      expect(row.messages_deleted_at).toBeTruthy();
    });
  });

  it("não quebra se as colunas ainda não existirem (42P01)", () => {
    const db = loadDbWith({}, { missingTable: true });
    return expect(db.markMessagesDeleted("camp-1", { deletedCount: 1, failedCount: 0 })).resolves.toBeUndefined();
  });
});

describe("getCampaignsSummaryByIds", () => {
  it("traz status, created_at e o resumo de apagamento pelas ids pedidas", () => {
    const campaigns = [
      { id: "camp-1", status: "completed", created_at: "2026-01-01T00:00:00.000Z", messages_deleted_at: null },
      { id: "camp-2", status: "running", created_at: "2026-01-02T00:00:00.000Z" },
      { id: "camp-3", status: "completed", created_at: "2026-01-03T00:00:00.000Z" },
    ];
    const db = loadDbWith({ dops_campaigns: campaigns });
    return db.getCampaignsSummaryByIds(["camp-1", "camp-3"]).then((result) => {
      expect(Object.keys(result).sort()).toEqual(["camp-1", "camp-3"]);
      expect(result["camp-1"].status).toBe("completed");
      expect(result["camp-3"].created_at).toBe("2026-01-03T00:00:00.000Z");
    });
  });

  it("devolve objeto vazio pra lista de ids vazia", () => {
    const db = loadDbWith({});
    return db.getCampaignsSummaryByIds([]).then((result) => {
      expect(result).toEqual({});
    });
  });
});
