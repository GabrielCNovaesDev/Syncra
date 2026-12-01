import { describe, expect, it } from "vitest";
import { excedeTeto, periodoDoMes } from "./limites.js";
import { montarCsv, montarFunil, taxa } from "./metricas.js";
import { criarLimitador, hashDoToken, novoSlug, tokenConfere } from "./publico.js";

describe("teto do plano", () => {
  it("bloqueia ao atingir o teto e nunca bloqueia plano ilimitado", () => {
    expect(excedeTeto(999, 1000)).toBe(false);
    expect(excedeTeto(1000, 1000)).toBe(true);
    expect(excedeTeto(10 ** 9, null)).toBe(false);
  });
  it("usa o primeiro dia do mês em UTC", () => {
    expect(periodoDoMes(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12-01");
  });
});

describe("métricas", () => {
  it("calcula taxa com uma casa decimal e sem dividir por zero", () => {
    expect(taxa(1, 3)).toBe(33.3);
    expect(taxa(0, 0)).toBe(0);
  });
  it("mantém a ordem das etapas e zera etapas sem visita", () => {
    const funil = montarFunil([{ id: "a", tipo: "mensagem" }, { id: "b", tipo: "pergunta" }],
      new Map([["a", 5]]), new Map([["a", 2]]));
    expect(funil).toEqual([
      { id: "a", tipo: "mensagem", visitas: 5, abandonos: 2 },
      { id: "b", tipo: "pergunta", visitas: 0, abandonos: 0 },
    ]);
  });
  it("neutraliza fórmulas e escapa aspas no CSV", () => {
    const csv = montarCsv(["nome"], [{ data: "d", estado: "encerrada", origem: "publico", variaveis: { nome: '=HYPERLINK("x")' } }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("link público", () => {
  it("gera slugs distintos no formato esperado", () => {
    const slugs = new Set(Array.from({ length: 50 }, () => novoSlug()));
    expect(slugs.size).toBe(50);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9]{10}$/);
  });
  it("só aceita o token que gerou o hash guardado", () => {
    const guardado = hashDoToken("segredo");
    expect(tokenConfere("segredo", guardado)).toBe(true);
    expect(tokenConfere("outro", guardado)).toBe(false);
    expect(tokenConfere(undefined, guardado)).toBe(false);
    expect(tokenConfere("segredo", null)).toBe(false);
  });
  it("limita requisições por janela", () => {
    const permitir = criarLimitador(2, 1000);
    expect([permitir("ip", 0), permitir("ip", 10), permitir("ip", 20)]).toEqual([true, true, false]);
    expect(permitir("ip", 2000)).toBe(true);
    expect(permitir("outro-ip", 20)).toBe(true);
  });
});
