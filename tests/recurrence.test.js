import { describe, it, expect } from "vitest";
import { nextRecurrenceDate } from "../shared/supabase.js";

describe("nextRecurrenceDate", () => {
  it("calcula a próxima ocorrência semanal corretamente para horário >= 21:00 BRT", () => {
    // Segunda-feira 21:05 BRT = 2026-07-21T00:05:00Z (terça 00:05 UTC)
    const scheduledAt = "2026-07-21T00:05:00.000Z";
    const next = nextRecurrenceDate(scheduledAt, "weekly", "21:05", ["1", "2", "3", "4", "5"]); // seg a sex
    // Deve ser a PRÓXIMA ocorrência = terça-feira 21:05 BRT, não quarta-feira
    // (bug histórico: horários >= 21:00 BRT faziam a data estourar 24h duas
    // vezes e pular um dia inteiro da recorrência).
    const brtEquivalent = new Date(next.getTime() - 3 * 60 * 60 * 1000);
    expect(brtEquivalent.getUTCDay()).toBe(2); // terça
    expect(next.toISOString()).toBe("2026-07-22T00:05:00.000Z");
  });

  it("calcula a próxima ocorrência semanal corretamente para horário < 21:00 BRT", () => {
    // Segunda-feira 10:00 BRT = 2026-07-20T13:00:00Z
    const scheduledAt = "2026-07-20T13:00:00.000Z";
    const next = nextRecurrenceDate(scheduledAt, "weekly", "10:00", ["1", "2", "3", "4", "5"]);
    const brtEquivalent = new Date(next.getTime() - 3 * 60 * 60 * 1000);
    expect(brtEquivalent.getUTCDay()).toBe(2); // terça
  });

  it("não pula nenhum dia ao longo de uma semana inteira (seg a sex, 21:05 BRT)", () => {
    let cursor = "2026-07-20T00:05:00.000Z"; // domingo 21:05 BRT (ponto de partida arbitrário)
    const weekdaysSeen = [];
    for (let i = 0; i < 5; i++) {
      const next = nextRecurrenceDate(cursor, "weekly", "21:05", ["1", "2", "3", "4", "5"]);
      const brtEquivalent = new Date(next.getTime() - 3 * 60 * 60 * 1000);
      weekdaysSeen.push(brtEquivalent.getUTCDay());
      cursor = next.toISOString();
    }
    // Deve passar por segunda, terça, quarta, quinta, sexta — em sequência, sem pular nenhum
    expect(weekdaysSeen).toEqual([1, 2, 3, 4, 5]);
  });

  it("calcula a próxima ocorrência diária corretamente pra horário >= 21:00 BRT (não deveria pular um dia)", () => {
    let cursor = "2026-07-20T01:00:00.000Z"; // domingo 22:00 BRT
    const dates = [];
    for (let i = 0; i < 3; i++) {
      const next = nextRecurrenceDate(cursor, "daily", "22:00", []);
      const brtEquivalent = new Date(next.getTime() - 3 * 60 * 60 * 1000);
      dates.push(brtEquivalent.getUTCDate());
      cursor = next.toISOString();
    }
    // Datas consecutivas (BRT) — sem pular nenhum dia
    expect(dates[1] - dates[0]).toBe(1);
    expect(dates[2] - dates[1]).toBe(1);
  });

  it("retorna null quando o tipo de recorrência é inválido", () => {
    expect(nextRecurrenceDate("2026-07-21T00:05:00.000Z", "monthly", "21:05", [])).toBeNull();
  });

  it("retorna null quando não há dias configurados numa recorrência semanal", () => {
    expect(nextRecurrenceDate("2026-07-21T00:05:00.000Z", "weekly", "21:05", [])).toBeNull();
  });
});
