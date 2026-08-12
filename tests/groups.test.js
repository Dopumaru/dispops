// tests/groups.test.js — cobre o recurso de grupos (shared/supabase.js +
// shared/groupSend.js), isolado do resto do sistema.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import NodeModule from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

function makeFakeClient(tables) {
  return {
    from(table) {
      const rows = tables[table] || (tables[table] = []);
      let filters = [];
      let orderCol = null;
      let limitN = null;
      let insertObj = null;
      let updateObj = null;
      let isDelete = false;
      let single = false;

      const b = {
        select() { return b; },
        eq(col, val) { filters.push((r) => String(r[col]) === String(val)); return b; },
        in(col, vals) { filters.push((r) => vals.map(String).includes(String(r[col]))); return b; },
        lte(col, val) { filters.push((r) => new Date(r[col]) <= new Date(val)); return b; },
        order(col) { orderCol = col; return b; },
        limit(n) { limitN = n; return b; },
        insert(obj) { insertObj = obj; return b; },
        update(obj) { updateObj = obj; return b; },
        delete() { isDelete = true; return b; },
        single() { single = true; return b; },
        maybeSingle() {
          const data = rows.filter((r) => filters.every((f) => f(r)));
          return Promise.resolve({ data: data[0] || null, error: null });
        },
        then(resolve, reject) { return exec().then(resolve, reject); },
      };

      function exec() {
        if (insertObj) {
          const row = { id: `row-${rows.length}-${Date.now()}-${Math.random()}`, created_at: new Date().toISOString(), ...insertObj };
          rows.push(row);
          return Promise.resolve({ data: single ? row : [row], error: null });
        }
        let data = rows.filter((r) => filters.every((f) => f(r)));
        if (updateObj) {
          for (const r of data) Object.assign(r, updateObj);
          return Promise.resolve({ data, error: null });
        }
        if (isDelete) {
          for (const r of data) {
            const idx = rows.indexOf(r);
            if (idx >= 0) rows.splice(idx, 1);
          }
          return Promise.resolve({ data, error: null });
        }
        if (orderCol) data = [...data].sort((a, c) => (a[orderCol] > c[orderCol] ? 1 : -1));
        if (limitN != null) data = data.slice(0, limitN);
        return Promise.resolve({ data, error: null });
      }
      return b;
    },
  };
}

let origResolve = null;
let tmpFile = null;

function loadDbWith(tables) {
  global.__TEST_FAKE_CLIENT__ = makeFakeClient(tables);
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

describe("grupos — cadastro", () => {
  it("cadastra e lista grupos de um bot", () => {
    const db = loadDbWith({});
    return db.createGroup({ botId: "bot-1", chatId: "-100123", title: "Grupo teste", type: "supergroup", createdBy: "teste" })
      .then(() => db.listGroups("bot-1"))
      .then((groups) => {
        expect(groups.length).toBe(1);
        expect(groups[0].title).toBe("Grupo teste");
        expect(groups[0].chat_id).toBe("-100123");
      });
  });

  it("listGroups sem botId traz de todos os bots", () => {
    const db = loadDbWith({});
    return db.createGroup({ botId: "bot-1", chatId: "-1" })
      .then(() => db.createGroup({ botId: "bot-2", chatId: "-2" }))
      .then(() => db.listGroups())
      .then((groups) => expect(groups.length).toBe(2));
  });

  it("getGroupsByIds só traz os ids pedidos", () => {
    const db = loadDbWith({});
    return Promise.all([
      db.createGroup({ botId: "bot-1", chatId: "-1" }),
      db.createGroup({ botId: "bot-1", chatId: "-2" }),
    ]).then(([g1]) => db.getGroupsByIds([g1.id])).then((groups) => {
      expect(groups.length).toBe(1);
      expect(groups[0].chat_id).toBe("-1");
    });
  });

  it("deleteGroup remove o grupo", () => {
    const db = loadDbWith({});
    return db.createGroup({ botId: "bot-1", chatId: "-1" })
      .then((g) => db.deleteGroup(g.id))
      .then(() => db.listGroups("bot-1"))
      .then((groups) => expect(groups.length).toBe(0));
  });
});

describe("grupos — disparos", () => {
  it("createGroupSend imediato nasce com status running", () => {
    const db = loadDbWith({});
    return db.createGroupSend({ botId: "bot-1", groupIds: ["g1", "g2"], message: "oi" }).then((gs) => {
      expect(gs.status).toBe("running");
      expect(gs.scheduled_at).toBeNull();
    });
  });

  it("createGroupSend agendado nasce com status pending", () => {
    const db = loadDbWith({});
    const future = new Date(Date.now() + 3600000).toISOString();
    return db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "oi", scheduledAt: future }).then((gs) => {
      expect(gs.status).toBe("pending");
      expect(gs.scheduled_at).toBe(future);
    });
  });

  it("getPendingGroupSends só traz agendados já vencidos", () => {
    const db = loadDbWith({});
    const past = new Date(Date.now() - 1000).toISOString();
    const future = new Date(Date.now() + 3600000).toISOString();
    return Promise.all([
      db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "vencido", scheduledAt: past }),
      db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "futuro", scheduledAt: future }),
    ]).then(() => db.getPendingGroupSends()).then((pending) => {
      expect(pending.length).toBe(1);
      expect(pending[0].message).toBe("vencido");
    });
  });

  it("updateGroupSendResult grava contadores e status final", () => {
    const db = loadDbWith({});
    return db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "oi" })
      .then((gs) => db.updateGroupSendResult(gs.id, { status: "completed", sentCount: 2, failedCount: 1 }).then(() => gs.id))
      .then((id) => db.getGroupSend(id))
      .then((gs) => {
        expect(gs.status).toBe("completed");
        expect(gs.sent_count).toBe(2);
        expect(gs.failed_count).toBe(1);
      });
  });

  it("cancelGroupSend só cancela o que ainda está pending", () => {
    const db = loadDbWith({});
    return db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "oi" })
      .then((gs) => db.updateGroupSendResult(gs.id, { status: "completed", sentCount: 1, failedCount: 0 }).then(() => gs.id))
      .then((id) => db.cancelGroupSend(id, "teste").then(() => id))
      .then((id) => db.getGroupSend(id))
      .then((gs) => expect(gs.status).toBe("completed")); // não foi cancelado, já tinha terminado
  });

  it("getActiveGroupSends e getGroupSendHistory separam por status", () => {
    const db = loadDbWith({});
    return Promise.all([
      db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "pendente", scheduledAt: new Date(Date.now() + 3600000).toISOString() }),
      db.createGroupSend({ botId: "bot-1", groupIds: ["g1"], message: "concluido" })
        .then((gs) => db.updateGroupSendResult(gs.id, { status: "completed", sentCount: 1, failedCount: 0 })),
    ]).then(() => Promise.all([db.getActiveGroupSends(), db.getGroupSendHistory()]))
      .then(([active, history]) => {
        expect(active.length).toBe(1);
        expect(active[0].message).toBe("pendente");
        expect(history.length).toBe(1);
        expect(history[0].message).toBe("concluido");
      });
  });

  it("createGroupSend recorrente grava os campos de recorrência", () => {
    const db = loadDbWith({});
    const first = new Date(Date.now() + 3600000).toISOString();
    return db.createGroupSend({
      botId: "bot-1", groupIds: ["g1"], message: "aviso diário", scheduledAt: first,
      isRecurring: true, recurrenceType: "daily", recurrenceTime: "09:00",
    }).then((gs) => {
      expect(gs.is_recurring).toBe(true);
      expect(gs.recurrence_type).toBe("daily");
      expect(gs.recurrence_time).toBe("09:00");
    });
  });

  it("createNextGroupSendOccurrence cria a próxima ocorrência ligada à série", () => {
    const db = loadDbWith({});
    const first = new Date("2026-01-05T12:00:00.000Z").toISOString(); // segunda-feira
    return db.createGroupSend({
      botId: "bot-1", groupIds: ["g1", "g2"], message: "aviso semanal", scheduledAt: first,
      isRecurring: true, recurrenceType: "weekly", recurrenceTime: "09:00", recurrenceDays: ["1"], // segundas
    })
      .then((gs) => db.createNextGroupSendOccurrence(gs))
      .then((next) => {
        expect(next).not.toBeNull();
        expect(next.status).toBe("pending");
        expect(next.group_ids).toEqual(["g1", "g2"]);
        expect(next.recurring_parent_id).toBeTruthy();
        // próxima segunda-feira depois da base
        expect(new Date(next.scheduled_at).getTime()).toBeGreaterThan(new Date(first).getTime());
      });
  });

  it("createNextGroupSendOccurrence respeita a data final da recorrência", () => {
    const db = loadDbWith({});
    const first = new Date("2026-01-05T12:00:00.000Z").toISOString();
    return db.createGroupSend({
      botId: "bot-1", groupIds: ["g1"], message: "aviso", scheduledAt: first,
      isRecurring: true, recurrenceType: "daily", recurrenceTime: "09:00",
      recurrenceEndDate: new Date("2026-01-06T00:00:00.000Z").toISOString(), // acaba antes da próxima ocorrência
    })
      .then((gs) => db.createNextGroupSendOccurrence(gs))
      .then((next) => expect(next).toBeNull());
  });

  it("cancelGroupSendSeries cancela tanto pela raiz quanto por uma ocorrência gerada", () => {
    const db = loadDbWith({});
    const first = new Date("2026-01-05T12:00:00.000Z").toISOString();
    return db.createGroupSend({
      botId: "bot-1", groupIds: ["g1"], message: "aviso", scheduledAt: first,
      isRecurring: true, recurrenceType: "daily", recurrenceTime: "09:00",
    })
      .then((root) => db.createNextGroupSendOccurrence(root).then((next) => ({ root, next })))
      .then(({ root, next }) => db.cancelGroupSendSeries(root.id, "teste").then(() => next.id))
      .then((nextId) => db.getGroupSend(nextId))
      .then((next) => expect(next.status).toBe("canceled"));
  });
});

describe("sendToGroups", () => {
  function loadGroupSendWith(fakeBotImpl) {
    const fakeBotModulePath = path.join(os.tmpdir(), `fake-tg-bot-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`);
    fs.writeFileSync(fakeBotModulePath, `
      class FakeBot {
        constructor() {}
      }
      module.exports = FakeBot;
    `);
    // Monkeypatch: substitui o require de node-telegram-bot-api por uma
    // classe cujos métodos vêm de fakeBotImpl (definido em cada teste).
    const origResolveTg = NodeModule._resolveFilename;
    NodeModule._resolveFilename = function (request, ...args) {
      if (request === "node-telegram-bot-api") return fakeBotModulePath;
      return origResolveTg.call(this, request, ...args);
    };
    const modPath = require.resolve(fakeBotModulePath);
    delete require.cache[modPath];
    const FakeBot = require(fakeBotModulePath);
    Object.assign(FakeBot.prototype, fakeBotImpl);

    const groupSendPath = require.resolve("../shared/groupSend.js");
    delete require.cache[groupSendPath];
    const mod = require("../shared/groupSend.js");

    NodeModule._resolveFilename = origResolveTg;
    fs.unlinkSync(fakeBotModulePath);
    return mod;
  }

  it("envia texto pra todos os grupos e conta sucesso", async () => {
    const calls = [];
    const { sendToGroups } = loadGroupSendWith({
      sendMessage(chatId, text) { calls.push({ chatId, text }); return Promise.resolve({ message_id: 1 }); },
    });
    const result = await sendToGroups("fake-token", [{ chat_id: "-1" }, { chat_id: "-2" }], { message: "oi", fileType: "text" });
    expect(result.sentCount).toBe(2);
    expect(result.failedCount).toBe(0);
    expect(calls.length).toBe(2);
    expect(calls[0].text).toContain("oi");
  });

  it("conta falha por grupo sem interromper os outros", async () => {
    const { sendToGroups } = loadGroupSendWith({
      sendMessage(chatId) {
        if (chatId === "-2") return Promise.reject(new Error("bot removido do grupo"));
        return Promise.resolve({ message_id: 1 });
      },
    });
    const result = await sendToGroups("fake-token", [{ chat_id: "-1" }, { chat_id: "-2" }, { chat_id: "-3" }], { message: "oi", fileType: "text" });
    expect(result.sentCount).toBe(2);
    expect(result.failedCount).toBe(1);
    expect(result.errors[0].chatId).toBe("-2");
  });

  it("usa sendPhoto quando fileType é photo, com legenda", async () => {
    const calls = [];
    const { sendToGroups } = loadGroupSendWith({
      sendPhoto(chatId, fileUrl, opts) { calls.push({ chatId, fileUrl, opts }); return Promise.resolve({ message_id: 1 }); },
    });
    await sendToGroups("fake-token", [{ chat_id: "-1" }], { fileType: "photo", fileUrl: "http://x/foto.jpg", caption: "legenda" });
    expect(calls[0].fileUrl).toBe("http://x/foto.jpg");
    expect(calls[0].opts.caption).toContain("legenda");
  });
});
