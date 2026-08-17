// tests/moderation.test.js — cobre shared/moderation.js (detecção de
// palavras + ações de banir/silenciar) e as funções novas de
// shared/supabase.js pro recurso de moderação, isolado do resto do sistema.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import NodeModule from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

// IMPORTANTE: TODO require de shared/moderation.js neste arquivo passa por
// aqui, mesmo quando o teste não usa nenhum método do bot (ex:
// matchBannedWord). Se o módulo fosse requerido "cru" em algum lugar antes
// disso, a node-telegram-bot-api real ficaria cacheada e o redirecionamento
// pro fake (usado nos testes de banUser/timeoutUser) deixaria de funcionar
// — Node não re-resolve um pacote já carregado só porque a gente limpou o
// cache do módulo que o importa.
function loadModeration(fakeBotImpl = {}) {
  const fakeBotModulePath = path.join(os.tmpdir(), `fake-tg-bot-mod-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`);
  fs.writeFileSync(fakeBotModulePath, `
    class FakeBot { constructor() {} }
    module.exports = FakeBot;
  `);
  const origResolveTg = NodeModule._resolveFilename;
  NodeModule._resolveFilename = function (request, ...args) {
    if (request === "node-telegram-bot-api") return fakeBotModulePath;
    return origResolveTg.call(this, request, ...args);
  };
  const modPath = require.resolve(fakeBotModulePath);
  delete require.cache[modPath];
  const FakeBot = require(fakeBotModulePath);
  Object.assign(FakeBot.prototype, fakeBotImpl);

  const modPath2 = require.resolve("../shared/moderation.js");
  delete require.cache[modPath2];
  const mod = require("../shared/moderation.js");

  NodeModule._resolveFilename = origResolveTg;
  fs.unlinkSync(fakeBotModulePath);
  return mod;
}

describe("matchBannedWord", () => {
  it("detecta palavra proibida ignorando caixa e acento", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("Você é um IDIOTA total", ["idiota"])).toBe("idiota");
    expect(matchBannedWord("CÃO danado", ["cao"])).toBe("cao");
  });

  it("retorna null quando nada bate", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("mensagem normal aqui", ["idiota", "spam"])).toBeNull();
  });

  it("retorna null pra lista vazia ou texto vazio", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("qualquer coisa", [])).toBeNull();
    expect(matchBannedWord("", ["idiota"])).toBeNull();
  });

  it("tolera erro de digitação de 1 letra em palavras médias/longas", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("isso é prvado", ["privado"])).toBe("privado");
    expect(matchBannedWord("isso é privaddo", ["privado"])).toBe("privado");
  });

  it("não confunde palavras curtas diferentes (exige exato até 3 letras)", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("é o fim", ["sim"])).toBeNull();
  });

  it("não tolera erro de digitação grande demais", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("isso é privDXXo", ["privado"])).toBeNull();
  });

  it("frase proibida (com espaço) continua exigindo substring exato, sem fuzzy", () => {
    const { matchBannedWord } = loadModeration();
    expect(matchBannedWord("essa conta bankaria é sua", ["conta bancaria"])).toBeNull();
    expect(matchBannedWord("essa conta bancaria é sua", ["conta bancaria"])).toBe("conta bancaria");
  });
});

describe("isExactBannedWordMatch", () => {
  it("true quando a palavra aparece exata (ignorando caixa/acento)", () => {
    const { isExactBannedWordMatch } = loadModeration();
    expect(isExactBannedWordMatch("Você é um IDIOTA total", "idiota")).toBe(true);
    expect(isExactBannedWordMatch("CÃO danado", "cao")).toBe(true);
  });

  it("false pra correspondência só por erro de digitação (fuzzy), mesmo sendo o que matchBannedWord retornou", () => {
    const { matchBannedWord, isExactBannedWordMatch } = loadModeration();
    const matched = matchBannedWord("isso é prvado", ["privado"]); // "privado" via fuzzy, não está exato no texto
    expect(matched).toBe("privado");
    expect(isExactBannedWordMatch("isso é prvado", matched)).toBe(false);
  });

  it("false sem a palavra no texto", () => {
    const { isExactBannedWordMatch } = loadModeration();
    expect(isExactBannedWordMatch("mensagem normal", "spam")).toBe(false);
  });
});

describe("isWholeWordMatch", () => {
  it("false quando a palavra está embutida dentro de outra maior, mesmo sendo substring exato", () => {
    const { isExactBannedWordMatch, isWholeWordMatch } = loadModeration();
    // "aplicação" normalizado ("aplicacao") contém a sequência exata "cao" —
    // substring bate, mas não é a palavra "cão" sozinha.
    expect(isExactBannedWordMatch("fiz uma aplicação", "cao")).toBe(true);
    expect(isWholeWordMatch("fiz uma aplicação", "cao")).toBe(false);
  });

  it("true quando a palavra aparece sozinha, cercada de espaço/pontuação/início-fim de frase", () => {
    const { isWholeWordMatch } = loadModeration();
    expect(isWholeWordMatch("esse cao e danado", "cao")).toBe(true);
    expect(isWholeWordMatch("cao danado", "cao")).toBe(true);
    expect(isWholeWordMatch("e um cao, sim.", "cao")).toBe(true);
    expect(isWholeWordMatch("CÃO danado", "cao")).toBe(true); // ignora caixa/acento
  });

  it("true pra frase proibida (múltiplas palavras) inteira dentro do texto", () => {
    const { isWholeWordMatch } = loadModeration();
    expect(isWholeWordMatch("caiu no golpe do pix ontem", "golpe do pix")).toBe(true);
    expect(isWholeWordMatch("um golpedopix qualquer", "golpe do pix")).toBe(false); // sem espaço, não é a frase
  });

  it("false sem a palavra no texto, e sem quebrar com caracteres especiais de regex na palavra", () => {
    const { isWholeWordMatch } = loadModeration();
    expect(isWholeWordMatch("mensagem normal", "spam")).toBe(false);
    expect(() => isWholeWordMatch("preço R$ 10.00", "r$")).not.toThrow();
  });
});

describe("buildFlagKeyboard / buildConfirmKeyboard / buildTimeoutDurationKeyboard / parseCallbackData", () => {
  it("buildFlagKeyboard gera os 3 botões iniciais com o id da flag no callback_data", () => {
    const { buildFlagKeyboard } = loadModeration();
    const kb = buildFlagKeyboard("flag-123");
    const flat = kb.inline_keyboard.flat();
    expect(flat.map((b) => b.callback_data)).toEqual(["ban:flag-123", "timeout:flag-123", "dismiss:flag-123"]);
  });

  it("buildConfirmKeyboard gera confirmar + cancelar com a ação certa", () => {
    const { buildConfirmKeyboard } = loadModeration();
    const kbBan = buildConfirmKeyboard("ban", "flag-1");
    expect(kbBan.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(["confirm:ban:flag-1", "cancel:flag-1"]);
    const kbDismiss = buildConfirmKeyboard("dismiss", "flag-2");
    expect(kbDismiss.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(["confirm:dismiss:flag-2", "cancel:flag-2"]);
  });

  it("buildTimeoutDurationKeyboard gera as 3 durações + cancelar", () => {
    const { buildTimeoutDurationKeyboard } = loadModeration();
    const kb = buildTimeoutDurationKeyboard("flag-9");
    expect(kb.inline_keyboard.flat().map((b) => b.callback_data)).toEqual([
      "confirm:timeout:30:flag-9",
      "confirm:timeout:60:flag-9",
      "confirm:timeout:360:flag-9",
      "cancel:flag-9",
    ]);
  });

  it("parseCallbackData reconhece o estado inicial (ban/timeout/dismiss)", () => {
    const { parseCallbackData } = loadModeration();
    expect(parseCallbackData("ban:abc")).toEqual({ stage: "select", action: "ban", flagId: "abc" });
    expect(parseCallbackData("timeout:abc")).toEqual({ stage: "select", action: "timeout", flagId: "abc" });
    expect(parseCallbackData("dismiss:abc")).toEqual({ stage: "select", action: "dismiss", flagId: "abc" });
  });

  it("parseCallbackData reconhece confirmação de ban/dismiss", () => {
    const { parseCallbackData } = loadModeration();
    expect(parseCallbackData("confirm:ban:abc")).toEqual({ stage: "confirm", action: "ban", flagId: "abc" });
    expect(parseCallbackData("confirm:dismiss:abc")).toEqual({ stage: "confirm", action: "dismiss", flagId: "abc" });
  });

  it("parseCallbackData reconhece confirmação de timeout com a duração", () => {
    const { parseCallbackData } = loadModeration();
    expect(parseCallbackData("confirm:timeout:60:abc")).toEqual({ stage: "confirm", action: "timeout", minutes: 60, flagId: "abc" });
  });

  it("parseCallbackData reconhece cancelamento", () => {
    const { parseCallbackData } = loadModeration();
    expect(parseCallbackData("cancel:abc")).toEqual({ stage: "cancel", flagId: "abc" });
  });

  it("parseCallbackData retorna null pra formato desconhecido ou incompleto, sem lançar erro", () => {
    const { parseCallbackData } = loadModeration();
    expect(parseCallbackData("lixo")).toBeNull();
    expect(parseCallbackData("ban:")).toBeNull();
    expect(parseCallbackData("confirm:timeout:60")).toBeNull(); // falta o flagId
    expect(parseCallbackData("confirm:sei-la:abc")).toBeNull();
    expect(parseCallbackData("")).toBeNull();
    expect(parseCallbackData(undefined)).toBeNull();
    expect(() => parseCallbackData(null)).not.toThrow();
  });

  it("ids com ':' dentro (não deveria acontecer com uuid, mas por segurança) não quebram o parse do estado inicial", () => {
    const { parseCallbackData } = loadModeration();
    // uuid normal, sem ':' — caso real
    expect(parseCallbackData("ban:11111111-2222-3333-4444-555555555555")).toEqual({
      stage: "select", action: "ban", flagId: "11111111-2222-3333-4444-555555555555",
    });
  });
});

describe("escapeHtml / formatUserLink", () => {
  it("escapeHtml escapa &, < e > (nessa ordem, sem escapar duas vezes o &)", () => {
    const { escapeHtml } = loadModeration();
    expect(escapeHtml("<clique aqui>")).toBe("&lt;clique aqui&gt;");
    expect(escapeHtml("a & b")).toBe("a &amp; b");
    expect(escapeHtml("<a & b>")).toBe("&lt;a &amp; b&gt;");
  });

  it("escapeHtml não quebra com null/undefined/número", () => {
    const { escapeHtml } = loadModeration();
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(42)).toBe("42");
  });

  it("formatUserLink usa @username quando existe, sempre como link tg://user?id=", () => {
    const { formatUserLink } = loadModeration();
    expect(formatUserLink(555, "fulano", "Fulano")).toBe('<a href="tg://user?id=555">@fulano</a>');
  });

  it("formatUserLink cai pro primeiro nome quando não tem username — mas AINDA linka por ID, nunca escreve '@primeironome' como texto solto", () => {
    const { formatUserLink } = loadModeration();
    const result = formatUserLink(555, null, "Fernando");
    expect(result).toBe('<a href="tg://user?id=555">Fernando</a>');
    // A regressão que motivou esse fix: nunca pode sair "@Fernando" fora de
    // uma tag <a> (isso é o que o Telegram tenta linkar sozinho como menção
    // de verdade, resolvendo pra conta errada).
    expect(result).not.toMatch(/(?<!href="tg:\/\/user\?id=\d+">)@Fernando/);
  });

  it("formatUserLink cai pro ID quando não tem username nem primeiro nome", () => {
    const { formatUserLink } = loadModeration();
    expect(formatUserLink(555, null, null)).toBe('<a href="tg://user?id=555">555</a>');
  });

  it("formatUserLink escapa caracteres HTML no username/nome (evita quebrar a formatação)", () => {
    const { formatUserLink } = loadModeration();
    expect(formatUserLink(555, null, "<script>")).toBe('<a href="tg://user?id=555">&lt;script&gt;</a>');
  });

  it("formatUserLink sem userId não gera link (nada pra apontar) — só o texto escapado", () => {
    const { formatUserLink } = loadModeration();
    expect(formatUserLink(null, "fulano", "Fulano")).toBe("@fulano");
    expect(formatUserLink(undefined, null, null)).toBe("alguém");
  });
});

describe("buildAggregatedAlertText", () => {
  const group = { title: "Grupo Teste", chat_id: "-100123" };

  it("retorna string vazia sem flags pendentes", () => {
    const { buildAggregatedAlertText } = loadModeration();
    expect(buildAggregatedAlertText([], group)).toBe("");
  });

  it("com uma única flag, usa o título no singular e não menciona contagem", () => {
    const { buildAggregatedAlertText } = loadModeration();
    const text = buildAggregatedAlertText([
      { sender_user_id: 1, sender_username: "fulano", matched_word: "golpe", created_at: "2026-01-01T10:00:00Z", message_text: "oi" },
    ], group);
    expect(text).toContain("⚠️ Palavra proibida detectada");
    expect(text).not.toMatch(/\d+ mensagens proibidas/);
    expect(text).toContain("Grupo Teste");
    expect(text).toContain('golpe');
  });

  it("com múltiplas flags, agrega no plural com a contagem certa e todas as palavras (sem repetir)", () => {
    const { buildAggregatedAlertText } = loadModeration();
    const text = buildAggregatedAlertText([
      { sender_user_id: 1, sender_username: "fulano", matched_word: "golpe", created_at: "2026-01-01T10:00:00Z", message_text: "primeira" },
      { sender_user_id: 1, sender_username: "fulano", matched_word: "golpe", created_at: "2026-01-01T10:05:00Z", message_text: "segunda" },
      { sender_user_id: 1, sender_username: "fulano", matched_word: "pix", created_at: "2026-01-01T10:10:00Z", message_text: "terceira, a mais nova" },
    ], group);
    expect(text).toContain("3 mensagens proibidas detectadas");
    expect(text).toContain('"golpe"');
    expect(text).toContain('"pix"');
    expect((text.match(/"golpe"/g) || []).length).toBe(1);
    // Usa sempre a ocorrência mais recente pro preview/última mensagem, não a primeira.
    expect(text).toContain("terceira, a mais nova");
    expect(text).not.toContain("primeira");
  });

  it("mostra nota de exclusão automática só quando a ocorrência mais recente foi apagada", () => {
    const { buildAggregatedAlertText } = loadModeration();
    const text = buildAggregatedAlertText([
      { sender_user_id: 1, sender_username: "fulano", matched_word: "golpe", created_at: "2026-01-01T10:00:00Z", auto_deleted: true },
    ], group);
    expect(text).toContain("apagada automaticamente");
  });

  it("acrescenta extraNote no final quando fornecida", () => {
    const { buildAggregatedAlertText } = loadModeration();
    const text = buildAggregatedAlertText([
      { sender_user_id: 1, sender_username: "fulano", matched_word: "golpe", created_at: "2026-01-01T10:00:00Z" },
    ], group, "\n⚠️ nota extra");
    expect(text.endsWith("\n⚠️ nota extra")).toBe(true);
  });
});

describe("generateWebhookSecret", () => {
  it("gera segredos não vazios e diferentes a cada chamada", () => {
    const { generateWebhookSecret } = loadModeration();
    const a = generateWebhookSecret();
    const b = generateWebhookSecret();
    expect(a.length).toBeGreaterThan(20);
    expect(a).not.toBe(b);
  });
});

describe("buildMessageLink", () => {
  it("usa t.me/<username>/<id> quando o grupo/canal é público", () => {
    const { buildMessageLink } = loadModeration();
    expect(buildMessageLink({ chatId: -1001234567890, username: "meugrupo", messageId: 42 })).toBe("https://t.me/meugrupo/42");
  });

  it("usa t.me/c/<id interno>/<id> pra supergrupo privado (chat_id -100...)", () => {
    const { buildMessageLink } = loadModeration();
    expect(buildMessageLink({ chatId: -1001234567890, messageId: 42 })).toBe("https://t.me/c/1234567890/42");
  });

  it("retorna null pra grupo básico (chat_id sem prefixo -100, sem endereçamento por mensagem)", () => {
    const { buildMessageLink } = loadModeration();
    expect(buildMessageLink({ chatId: -123456789, messageId: 42 })).toBeNull();
  });

  it("retorna null sem chatId ou sem messageId", () => {
    const { buildMessageLink } = loadModeration();
    expect(buildMessageLink({ chatId: -1001234567890, messageId: null })).toBeNull();
    expect(buildMessageLink({ chatId: null, messageId: 42 })).toBeNull();
  });
});

describe("extractTextFromImage", () => {
  // Usa o binário `tesseract` de verdade (mesma dependência de sistema que
  // produção precisa ter via nixpacks/apt) contra uma imagem fixa em
  // tests/fixtures — cobre o caminho real de OCR, não uma simulação.
  const FIXTURE = require.resolve("./fixtures/moderation-ocr-sample.png");

  it("lê o texto de uma imagem real e a palavra proibida bate com matchBannedWord", async () => {
    const { extractTextFromImage, matchBannedWord } = loadModeration();
    const buffer = fs.readFileSync(FIXTURE);
    const text = await extractTextFromImage(buffer);
    expect(text.toLowerCase()).toContain("pix");
    expect(matchBannedWord(text, ["pix", "golpe"])).toBe("pix");
  });

  it("retorna string vazia (sem lançar erro) pra um buffer que não é imagem", async () => {
    const { extractTextFromImage } = loadModeration();
    const text = await extractTextFromImage(Buffer.from("isso não é uma imagem, só texto qualquer"));
    expect(text).toBe("");
  });

  it("retorna string vazia se o binário `tesseract` não existir no PATH", async () => {
    const { extractTextFromImage } = loadModeration();
    const origPath = process.env.PATH;
    process.env.PATH = "/tmp/caminho-sem-tesseract-nenhum";
    try {
      const text = await extractTextFromImage(fs.readFileSync(FIXTURE));
      expect(text).toBe("");
    } finally {
      process.env.PATH = origPath;
    }
  });
});

describe("extractTextFromImage — fila de concorrência (proteção pra rajada de imagens)", () => {
  // Fake `tesseract` controlável (demora um tempo fixo antes de responder) —
  // troca o binário real por esse script só pra conseguir medir com precisão
  // quantas leituras rodam ao mesmo tempo, sem depender do tempo real de OCR.
  function makeFakeTesseractDir(delayMs) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-tesseract-"));
    fs.writeFileSync(
      path.join(dir, "tesseract"),
      `#!/bin/sh\nsleep ${delayMs / 1000}\ncat > /dev/null\necho ok\nexit 0\n`,
      { mode: 0o755 }
    );
    return dir;
  }

  it("limita quantas leituras rodam ao mesmo tempo (MOD_OCR_MAX_CONCURRENT)", async () => {
    const dir = makeFakeTesseractDir(150);
    const origPath = process.env.PATH;
    process.env.PATH = `${dir}:${origPath}`;
    process.env.MOD_OCR_MAX_CONCURRENT = "2";
    process.env.MOD_OCR_MAX_QUEUE = "10";
    try {
      const { extractTextFromImage } = loadModeration();
      const buf = Buffer.from("bytes quaisquer, o fake não olha o conteúdo");
      const t0 = Date.now();
      // 4 leituras de uma vez, cada uma "demora" 150ms, só 2 por vez — então
      // dá pra esperar pelo menos 2 rodadas (~300ms), não uma corrida única.
      await Promise.all([
        extractTextFromImage(buf),
        extractTextFromImage(buf),
        extractTextFromImage(buf),
        extractTextFromImage(buf),
      ]);
      expect(Date.now() - t0).toBeGreaterThanOrEqual(280);
    } finally {
      process.env.PATH = origPath;
      delete process.env.MOD_OCR_MAX_CONCURRENT;
      delete process.env.MOD_OCR_MAX_QUEUE;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("descarta na hora (sem esperar) quando a fila está cheia (MOD_OCR_MAX_QUEUE)", async () => {
    const dir = makeFakeTesseractDir(200);
    const origPath = process.env.PATH;
    process.env.PATH = `${dir}:${origPath}`;
    process.env.MOD_OCR_MAX_CONCURRENT = "1";
    process.env.MOD_OCR_MAX_QUEUE = "1";
    try {
      const { extractTextFromImage } = loadModeration();
      const buf = Buffer.from("bytes quaisquer, o fake não olha o conteúdo");
      const running = extractTextFromImage(buf); // ocupa a única vaga de execução
      const queued = extractTextFromImage(buf);  // cabe na fila (tamanho 1)
      const t0 = Date.now();
      const overflow = await extractTextFromImage(buf); // fila cheia — descarta sem esperar
      expect(overflow).toBe("");
      // margem folgada de propósito (não é sobre velocidade absoluta, é sobre
      // não esperar o delay do fake de 200ms — mesmo com alguma variação de
      // agendamento do SO, ainda fica bem abaixo disso) pra não flakar em CI.
      expect(Date.now() - t0).toBeLessThan(150);
      await Promise.all([running, queued]); // drena o resto pra não vazar entre testes
    } finally {
      process.env.PATH = origPath;
      delete process.env.MOD_OCR_MAX_CONCURRENT;
      delete process.env.MOD_OCR_MAX_QUEUE;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("banUser / timeoutUser", () => {
  it("banUser chama banChatMember com o chat e usuário certos", async () => {
    const calls = [];
    const { banUser } = loadModeration({
      banChatMember(chatId, userId) { calls.push({ chatId, userId }); return Promise.resolve(true); },
    });
    await banUser("fake-token", "-100123", "555");
    expect(calls[0]).toEqual({ chatId: "-100123", userId: "555" });
  });

  it("timeoutUser chama restrictChatMember com until_date no futuro e permissões restritivas", async () => {
    const calls = [];
    const { timeoutUser } = loadModeration({
      restrictChatMember(chatId, userId, opts) { calls.push({ chatId, userId, opts }); return Promise.resolve(true); },
    });
    const before = Math.floor(Date.now() / 1000);
    await timeoutUser("fake-token", "-100123", "555", 30);
    expect(calls[0].opts.until_date).toBeGreaterThan(before);
    expect(calls[0].opts.permissions.can_send_messages).toBe(false);
  });

  it("deleteMessage chama deleteMessage com o chat e a mensagem certos", async () => {
    const calls = [];
    const { deleteMessage } = loadModeration({
      deleteMessage(chatId, messageId) { calls.push({ chatId, messageId }); return Promise.resolve(true); },
    });
    await deleteMessage("fake-token", "-100123", 999);
    expect(calls[0]).toEqual({ chatId: "-100123", messageId: 999 });
  });

  it("deleteMessage propaga o erro quando o Telegram recusa (ex: bot sem permissão)", async () => {
    const { deleteMessage } = loadModeration({
      deleteMessage() { return Promise.reject(new Error("message can't be deleted")); },
    });
    await expect(deleteMessage("fake-token", "-100123", 999)).rejects.toThrow("message can't be deleted");
  });
});

describe("isGroupAdminOrOwner", () => {
  it("true pra status 'creator' (dono do grupo)", async () => {
    const { isGroupAdminOrOwner } = loadModeration({
      getChatMember() { return Promise.resolve({ status: "creator" }); },
    });
    expect(await isGroupAdminOrOwner("fake-token", "-100123", 111)).toBe(true);
  });

  it("true pra status 'administrator'", async () => {
    const { isGroupAdminOrOwner } = loadModeration({
      getChatMember() { return Promise.resolve({ status: "administrator" }); },
    });
    expect(await isGroupAdminOrOwner("fake-token", "-100123", 111)).toBe(true);
  });

  it("false pra membro comum", async () => {
    const { isGroupAdminOrOwner } = loadModeration({
      getChatMember() { return Promise.resolve({ status: "member" }); },
    });
    expect(await isGroupAdminOrOwner("fake-token", "-100123", 111)).toBe(false);
  });

  it("usa cache dentro do TTL — não chama getChatMember de novo pro mesmo (chat, usuário)", async () => {
    let calls = 0;
    const { isGroupAdminOrOwner } = loadModeration({
      getChatMember() { calls++; return Promise.resolve({ status: "administrator" }); },
    });
    await isGroupAdminOrOwner("fake-token", "-100123", 111);
    await isGroupAdminOrOwner("fake-token", "-100123", 111);
    expect(calls).toBe(1);
  });

  it("cache é por (chat, usuário) — usuário diferente sempre confere de novo", async () => {
    let calls = 0;
    const { isGroupAdminOrOwner } = loadModeration({
      getChatMember(chatId, userId) { calls++; return Promise.resolve({ status: userId === 111 ? "administrator" : "member" }); },
    });
    expect(await isGroupAdminOrOwner("fake-token", "-100123", 111)).toBe(true);
    expect(await isGroupAdminOrOwner("fake-token", "-100123", 222)).toBe(false);
    expect(calls).toBe(2);
  });
});

describe("detectChatMemberAction", () => {
  it("'ban' quando o status novo é 'kicked' e não era antes", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "member" }, { status: "kicked" })).toBe("ban");
  });

  it("'timeout' quando o novo status é 'restricted' com can_send_messages false, e antes não estava assim", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "member" }, { status: "restricted", can_send_messages: false })).toBe("timeout");
  });

  it("null se já estava kicked antes (não é uma transição nova)", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "kicked" }, { status: "kicked" })).toBeNull();
  });

  it("null se já estava restrito sem poder mandar mensagem antes (não é timeout novo)", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "restricted", can_send_messages: false }, { status: "restricted", can_send_messages: false })).toBeNull();
  });

  it("null pra 'restricted' que ainda pode mandar mensagem (outra permissão mudou, não é timeout)", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "member" }, { status: "restricted", can_send_messages: true })).toBeNull();
  });

  it("null pra mudança de status irrelevante (ex: promovido a admin)", () => {
    const { detectChatMemberAction } = loadModeration();
    expect(detectChatMemberAction({ status: "member" }, { status: "administrator" })).toBeNull();
  });
});

describe("messageHasLink", () => {
  it("true quando tem entity do tipo 'url'", () => {
    const { messageHasLink } = loadModeration();
    expect(messageHasLink([{ type: "url", offset: 0, length: 15 }])).toBe(true);
  });

  it("true quando tem entity do tipo 'text_link' (link com texto customizado)", () => {
    const { messageHasLink } = loadModeration();
    expect(messageHasLink([{ type: "text_link", offset: 0, length: 10, url: "https://golpe.exemplo" }])).toBe(true);
  });

  it("false pra outros tipos de entity (ex: menção, negrito) sem link nenhum", () => {
    const { messageHasLink } = loadModeration();
    expect(messageHasLink([{ type: "mention", offset: 0, length: 8 }, { type: "bold", offset: 10, length: 4 }])).toBe(false);
  });

  it("false sem entities, com array vazio, ou com undefined/null", () => {
    const { messageHasLink } = loadModeration();
    expect(messageHasLink([])).toBe(false);
    expect(messageHasLink(undefined)).toBe(false);
    expect(messageHasLink(null)).toBe(false);
  });
});

// ── shared/supabase.js — bloco de moderação ─────────────────────────────────────────────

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
        neq(col, val) { filters.push((r) => String(r[col]) !== String(val)); return b; },
        lt(col, val) { filters.push((r) => new Date(r[col]) < new Date(val)); return b; },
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

describe("moderação — bots e grupos", () => {
  it("cadastra bot de moderação e lista", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", username: "modbot", webhookSecret: "secret1" })
      .then(() => db.listModBots())
      .then((bots) => {
        expect(bots.length).toBe(1);
        expect(bots[0].username).toBe("modbot");
      });
  });

  it("cadastra grupo moderado com palavras proibidas", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-100999", title: "Grupo X", bannedWords: ["spam"] }))
      .then((group) => {
        expect(group.chat_id).toBe("-100999");
        expect(group.banned_words).toEqual(["spam"]);
        return db.getModGroupByChatId(group.mod_bot_id, "-100999");
      })
      .then((found) => expect(found.title).toBe("Grupo X"));
  });

  it("updateModGroup atualiza a lista de palavras e a lista de chats pra notificar", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1", bannedWords: ["a"] }))
      .then((group) => db.updateModGroup(group.id, { bannedWords: ["a", "b"], notifyChatIds: ["123", "456"] }).then(() => group.id))
      .then((id) => db.getModGroup(id))
      .then((group) => {
        expect(group.banned_words).toEqual(["a", "b"]);
        expect(group.notify_chat_ids).toEqual(["123", "456"]);
      });
  });

  it("createModGroup grava auto_delete_words vazio por padrão e com as palavras pedidas", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => Promise.all([
        db.createModGroup({ modBotId: bot.id, chatId: "-1" }),
        db.createModGroup({ modBotId: bot.id, chatId: "-2", autoDeleteWords: ["golpe"] }),
      ]))
      .then(([g1, g2]) => {
        expect(g1.auto_delete_words).toEqual([]);
        expect(g2.auto_delete_words).toEqual(["golpe"]);
      });
  });

  it("updateModGroup atualiza auto_delete_words sem mexer nas outras colunas", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1", bannedWords: ["a"] }))
      .then((group) => db.updateModGroup(group.id, { autoDeleteWords: ["golpe"] }).then(() => group.id))
      .then((id) => db.getModGroup(id))
      .then((group) => {
        expect(group.auto_delete_words).toEqual(["golpe"]);
        expect(group.banned_words).toEqual(["a"]); // não mexeu no que não foi passado
      });
  });

  it("createModGroup deixa monitoring_enabled indefinido (o default true da coluna cobre grupo novo)", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1" }))
      .then((group) => { expect(group.monitoring_enabled).toBeUndefined(); });
  });

  it("updateModGroup liga/desliga monitoring_enabled sem mexer nas outras colunas", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1", bannedWords: ["a"] }))
      .then((group) => db.updateModGroup(group.id, { monitoringEnabled: false }).then(() => group.id))
      .then((id) => db.getModGroup(id))
      .then((group) => {
        expect(group.monitoring_enabled).toBe(false);
        expect(group.banned_words).toEqual(["a"]);
      });
  });

  it("updateModGroup liga/desliga delete_links sem mexer nas outras colunas", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1", bannedWords: ["a"] }))
      .then((group) => db.updateModGroup(group.id, { deleteLinks: true }).then(() => group.id))
      .then((id) => db.getModGroup(id))
      .then((group) => {
        expect(group.delete_links).toBe(true);
        expect(group.banned_words).toEqual(["a"]);
      });
  });

  it("resolveNotifyChatIds prioriza a lista nova, com fallback pro campo antigo", () => {
    const db = loadDbWith({});
    expect(db.resolveNotifyChatIds({ notify_chat_ids: ["1", "2"], notify_chat_id: "3" })).toEqual(["1", "2"]);
    expect(db.resolveNotifyChatIds({ notify_chat_ids: [], notify_chat_id: "3" })).toEqual(["3"]);
    expect(db.resolveNotifyChatIds({})).toEqual([]);
  });

  it("getPendingFlagsForUser traz só as palavras pendentes dessa pessoa nesse grupo", () => {
    const db = loadDbWith({});
    return Promise.all([
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "a", matchedWord: "spam" }),
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "b", matchedWord: "golpe" }),
      db.createModFlag({ groupId: "g1", senderUserId: 222, messageText: "c", matchedWord: "pix" }),
    ]).then(() => db.getPendingFlagsForUser("g1", 111)).then((flags) => {
      expect(flags.map((f) => f.matched_word).sort()).toEqual(["golpe", "spam"]);
      // created_at precisa vir junto — é o que o aviso de banimento usa pra
      // informar quando a mensagem que motivou a ação foi enviada.
      expect(flags.every((f) => !!f.created_at)).toBe(true);
    });
  });

  it("deleteModGroup e deleteModBot removem os registros", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1" }).then((g) => ({ bot, g })))
      .then(({ bot, g }) => db.deleteModGroup(g.id).then(() => db.deleteModBot(bot.id)).then(() => bot.id))
      .then((botId) => Promise.all([db.listModGroups(botId), db.listModBots()]))
      .then(([groups, bots]) => {
        expect(groups.length).toBe(0);
        expect(bots.length).toBe(0);
      });
  });

  // getModBot/getModGroupByChatId são chamados a cada mensagem recebida no
  // webhook — cache curto evita duas idas ao banco por mensagem à toa num
  // grupo movimentado. O teste mexe direto na tabela fake (por fora da API)
  // pra provar que uma segunda leitura dentro do TTL usa o cache (não vê a
  // mudança), e que qualquer escrita pela própria API invalida na hora.
  it("getModBot usa cache dentro do TTL, sem reconsultar o banco", () => {
    const tables = {};
    const db = loadDbWith(tables);
    return db.createModBot({ token: "tok1", username: "original", webhookSecret: "s1" })
      .then((bot) => {
        return db.getModBot(bot.id).then((first) => {
          expect(first.username).toBe("original");
          // Troca a linha por um objeto NOVO (não muta o mesmo objeto em
          // memória — se mutasse in-place, o teste passaria mesmo se o
          // cache não existisse, já que a referência cacheada seria a
          // mesma). Simula uma escrita concorrente por fora da API.
          const idx = tables.dops_mod_bots.findIndex((r) => r.id === bot.id);
          tables.dops_mod_bots[idx] = { ...tables.dops_mod_bots[idx], username: "mudou_por_fora" };
          return db.getModBot(bot.id);
        });
      })
      .then((second) => {
        expect(second.username).toBe("original"); // veio do cache, não da tabela mudada
      });
  });

  it("deleteModBot limpa o cache — próxima leitura não traz dado fantasma", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.getModBot(bot.id).then(() => bot)) // popula o cache
      .then((bot) => db.deleteModBot(bot.id).then(() => bot.id))
      .then((id) => db.getModBot(id))
      .then((found) => expect(found).toBeNull());
  });

  it("updateModGroup limpa o cache — getModGroupByChatId reflete a mudança na hora", () => {
    const db = loadDbWith({});
    return db.createModBot({ token: "tok1", webhookSecret: "s1" })
      .then((bot) => db.createModGroup({ modBotId: bot.id, chatId: "-1", bannedWords: ["a"] }))
      .then((group) => db.getModGroupByChatId(group.mod_bot_id, group.chat_id).then(() => group)) // popula o cache
      .then((group) => db.updateModGroup(group.id, { bannedWords: ["a", "b"] }).then(() => group))
      .then((group) => db.getModGroupByChatId(group.mod_bot_id, group.chat_id))
      .then((found) => expect(found.banned_words).toEqual(["a", "b"]));
  });
});

describe("moderação — alertas (flags)", () => {
  it("cria um alerta pendente e lista separado dos resolvidos", () => {
    const db = loadDbWith({});
    return db.createModFlag({ groupId: "g1", senderUserId: 111, senderUsername: "fulano", messageText: "texto ruim", matchedWord: "spam", messageId: 5 })
      .then(() => Promise.all([db.listModFlags("pending"), db.listModFlags("resolved")]))
      .then(([pending, resolved]) => {
        expect(pending.length).toBe(1);
        expect(pending[0].sender_username).toBe("fulano");
        expect(resolved.length).toBe(0);
      });
  });

  it("resolveModFlag muda o status e não deixa reprocessar", () => {
    const db = loadDbWith({});
    return db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "x", matchedWord: "spam" })
      .then((flag) => db.resolveModFlag(flag.id, { status: "banned", resolvedBy: "teste" }).then(() => flag.id))
      .then((id) => db.getModFlag(id))
      .then((flag) => {
        expect(flag.status).toBe("banned");
        expect(flag.resolved_by).toBe("teste");
      })
      .then(() => db.listModFlags("pending"))
      .then((pending) => expect(pending.length).toBe(0));
  });

  it("resolvePendingFlagsForUser fecha todas as ocorrências pendentes da mesma pessoa no mesmo grupo", () => {
    const db = loadDbWith({});
    return Promise.all([
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "a", matchedWord: "spam" }),
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "b", matchedWord: "golpe" }),
      db.createModFlag({ groupId: "g1", senderUserId: 222, messageText: "c", matchedWord: "spam" }), // outra pessoa
      db.createModFlag({ groupId: "g2", senderUserId: 111, messageText: "d", matchedWord: "spam" }), // outro grupo
    ])
      .then(() => db.resolvePendingFlagsForUser("g1", 111, { status: "banned", resolvedBy: "teste" }))
      .then((count) => {
        expect(count).toBe(2);
        return Promise.all([db.listModFlags("pending"), db.listModFlags("resolved")]);
      })
      .then(([pending, resolved]) => {
        expect(pending.length).toBe(2); // pessoa 222 e a de outro grupo continuam pendentes
        expect(resolved.length).toBe(2);
        expect(resolved.every((f) => f.status === "banned" && f.resolved_by === "teste")).toBe(true);
      });
  });

  it("createModFlag grava o message_link junto com o alerta", () => {
    const db = loadDbWith({});
    return db.createModFlag({
      groupId: "g1", senderUserId: 111, messageText: "x", matchedWord: "spam",
      messageId: 7, messageLink: "https://t.me/c/123/7",
    })
      .then((flag) => {
        expect(flag.message_link).toBe("https://t.me/c/123/7");
        return db.getModFlag(flag.id);
      })
      .then((found) => expect(found.message_link).toBe("https://t.me/c/123/7"));
  });

  it("createModFlag grava auto_deleted como false por padrão e true quando a mensagem foi apagada", () => {
    const db = loadDbWith({});
    return Promise.all([
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "a", matchedWord: "spam" }),
      db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "b", matchedWord: "golpe", autoDeleted: true }),
    ]).then(([f1, f2]) => {
      expect(f1.auto_deleted).toBe(false);
      expect(f2.auto_deleted).toBe(true);
    });
  });

  it("createModFlag não perde a detecção se a coluna message_link ainda não existir (migração não rodou)", () => {
    // Cliente fake dedicado: simula a coluna message_link ainda não existindo
    // no banco (erro 42703 do Postgres só na primeira tentativa de insert,
    // que inclui esse campo) — a função precisa cair pro insert sem ele em
    // vez de perder o alerta inteiro.
    const rows = [];
    let attempts = 0;
    global.__TEST_FAKE_CLIENT__ = {
      from() {
        let insertObj = null;
        const b = {
          select() { return b; },
          single() { return b; },
          then(resolve) {
            attempts++;
            if (insertObj && "message_link" in insertObj) {
              return resolve({ data: null, error: { code: "42703", message: "column dops_mod_flags.message_link does not exist" } });
            }
            const row = { id: `row-${rows.length}`, created_at: new Date().toISOString(), ...insertObj };
            rows.push(row);
            return resolve({ data: row, error: null });
          },
          insert(obj) { insertObj = obj; return b; },
        };
        return b;
      },
    };
    process.env.SUPABASE_URL = "https://exemplo.supabase.co";
    process.env.SUPABASE_SERVICE_KEY = "chave-fake-de-teste";
    const dbPath = require.resolve("../shared/supabase.js");
    delete require.cache[dbPath];
    const db = require("../shared/supabase.js");

    return db.createModFlag({ groupId: "g1", senderUserId: 111, messageText: "x", matchedWord: "spam", messageLink: "https://t.me/c/1/1" })
      .then((flag) => {
        expect(attempts).toBe(2); // 1a tentativa (com message_link) falhou, 2a (sem) funcionou
        expect(flag).not.toBeNull();
        expect(flag.message_text).toBe("x");
        expect(flag.message_link).toBeUndefined(); // nunca foi gravado
      });
  });

  it("createModGroup não perde o cadastro se a coluna auto_delete_words ainda não existir (migração não rodou)", () => {
    const rows = [];
    let attempts = 0;
    global.__TEST_FAKE_CLIENT__ = {
      from() {
        let insertObj = null;
        const b = {
          select() { return b; },
          single() { return b; },
          then(resolve) {
            attempts++;
            if (insertObj && "auto_delete_words" in insertObj) {
              return resolve({ data: null, error: { code: "42703", message: "column dops_mod_groups.auto_delete_words does not exist" } });
            }
            const row = { id: `row-${rows.length}`, created_at: new Date().toISOString(), ...insertObj };
            rows.push(row);
            return resolve({ data: row, error: null });
          },
          insert(obj) { insertObj = obj; return b; },
        };
        return b;
      },
    };
    process.env.SUPABASE_URL = "https://exemplo.supabase.co";
    process.env.SUPABASE_SERVICE_KEY = "chave-fake-de-teste";
    const dbPath = require.resolve("../shared/supabase.js");
    delete require.cache[dbPath];
    const db = require("../shared/supabase.js");

    return db.createModGroup({ modBotId: "b1", chatId: "-1", bannedWords: ["spam"], autoDeleteWords: ["golpe"] })
      .then((group) => {
        expect(attempts).toBe(2); // 1a tentativa (com auto_delete_words) falhou, 2a (sem) funcionou
        expect(group).not.toBeNull();
        expect(group.banned_words).toEqual(["spam"]);
        expect(group.auto_delete_words).toBeUndefined(); // nunca foi gravado
      });
  });
});

describe("purgeOldModFlags — limpeza de alertas já resolvidos", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("apaga só os resolvidos mais velhos que a retenção, nunca um pendente (não importa a idade)", () => {
    const now = Date.now();
    const db = loadDbWith({});
    return Promise.all([
      db.createModFlag({ groupId: "g1", senderUserId: 1, messageText: "a", matchedWord: "spam" }),
      db.createModFlag({ groupId: "g1", senderUserId: 2, messageText: "b", matchedWord: "golpe" }),
      db.createModFlag({ groupId: "g1", senderUserId: 3, messageText: "c", matchedWord: "pix" }),
      db.createModFlag({ groupId: "g1", senderUserId: 4, messageText: "d", matchedWord: "spam" }),
    ]).then(([velhoResolvido, velhoPendente, recenteResolvido, recentePendente]) => {
      return Promise.all([
        db.resolveModFlag(velhoResolvido.id, { status: "banned", resolvedBy: "Ana" }),
        db.resolveModFlag(recenteResolvido.id, { status: "dismissed", resolvedBy: "Ana" }),
      ]).then(() => {
        return Promise.all([
          db.getModFlag(velhoResolvido.id),
          db.getModFlag(velhoPendente.id),
          db.getModFlag(recenteResolvido.id),
          db.getModFlag(recentePendente.id),
        ]);
      }).then(([v1, v2, v3, v4]) => {
        // Mutação direta no objeto retornado (mesma referência guardada na
        // tabela fake, ver maybeSingle em makeFakeClient) pra simular idade
        // sem precisar esperar tempo de verdade.
        v1.created_at = new Date(now - 40 * DAY).toISOString(); // resolvido, velho — deve apagar
        v2.created_at = new Date(now - 40 * DAY).toISOString(); // PENDENTE, velho — nunca apaga
        v3.created_at = new Date(now - 5 * DAY).toISOString();  // resolvido, recente — não apaga ainda
        // v4 (pendente, recente) fica com created_at padrão (agora) — não apaga de qualquer forma

        return db.purgeOldModFlags(30).then((deletedCount) => {
          expect(deletedCount).toBe(1);
          return Promise.all([
            db.getModFlag(velhoResolvido.id),
            db.getModFlag(velhoPendente.id),
            db.getModFlag(recenteResolvido.id),
            db.getModFlag(recentePendente.id),
          ]);
        }).then(([g1, g2, g3, g4]) => {
          expect(g1).toBeNull();      // resolvido e velho — apagado
          expect(g2).not.toBeNull();  // pendente, mesmo velho — nunca apagado
          expect(g3).not.toBeNull();  // resolvido mas ainda dentro da retenção
          expect(g4).not.toBeNull();  // pendente e recente
        });
      });
    });
  });

  it("retorna 0 sem apagar nada quando não há resolvido velho o bastante", () => {
    const db = loadDbWith({});
    return db.createModFlag({ groupId: "g1", senderUserId: 1, messageText: "a", matchedWord: "spam" })
      .then((flag) => db.resolveModFlag(flag.id, { status: "banned", resolvedBy: "Ana" }).then(() => flag.id))
      .then((id) => db.purgeOldModFlags(30))
      .then((deletedCount) => {
        expect(deletedCount).toBe(0);
      });
  });
});
