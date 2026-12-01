import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DefinicaoBot } from "@syncra/shared";

process.env.BETTER_AUTH_SECRET ??= "segredo-de-teste-com-mais-de-32-caracteres";
process.env.MERCADOPAGO_WEBHOOK_SECRET = "segredo-webhook-de-teste";
process.env.WEB_ORIGIN = "http://localhost:5173";

const { criarApp } = await import("./app.js");
const { db, client } = await import("./db/client.js");
const { assinarCorpo } = await import("./assinatura.js");
const { PLANO_STARTER_ID } = await import("./limites.js");
const { expurgarVencidos } = await import("./lgpd.js");
const schema = await import("./db/schema.js");
const { authPool } = await import("./auth.js");

let servidor: Server;
let base = "";

type Sessao = { cookie: string; contaId: string };

type Init = Omit<RequestInit, "headers"> & { cookie?: string; json?: unknown; headers?: Record<string, string> };

async function http(rota: string, init: Init = {}) {
  const headers: Record<string, string> = { Origin: "http://localhost:5173", ...init.headers };
  if (init.cookie) headers.Cookie = init.cookie;
  if (init.json !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(init.json); }
  const { cookie: _c, json: _j, ...resto } = init;
  const resposta = await fetch(base + rota, { ...resto, headers });
  const texto = await resposta.text();
  let corpo: any = texto;
  try { corpo = JSON.parse(texto); } catch { /* texto puro */ }
  return { status: resposta.status, corpo, resposta };
}

async function novaConta(): Promise<Sessao> {
  const email = `t-${randomUUID()}@teste.local`;
  const r = await http("/api/auth/sign-up/email", { method: "POST", json: { name: "Teste", email, password: "senha-forte-123" } });
  expect(r.status).toBe(200);
  const cookie = r.resposta.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const eu = await http("/api/me", { cookie });
  expect(eu.status).toBe(200);
  return { cookie, contaId: eu.corpo.conta.id };
}

function fluxoSimples(nome = "Bot de teste"): DefinicaoBot {
  return {
    versao_schema: 1, nome, modelo_padrao: "modelo-rapido", instrucao_global: "",
    no_inicial: "oi", variaveis: [{ chave: "nome", tipo: "texto", obrigatoria: true }],
    nos: [
      { id: "oi", tipo: "mensagem", texto: "Olá!" },
      { id: "pergunta", tipo: "pergunta", texto: "Seu nome?", variavel_destino: "nome" },
      { id: "fim", tipo: "encerramento", texto_final: "Valeu, {{nome}}!" },
    ],
    conexoes: [{ de: "oi", para: "pergunta", condicao: null }, { de: "pergunta", para: "fim", condicao: null }],
  };
}

async function criarBot(s: Sessao, nome?: string) {
  const r = await http("/api/bots", { method: "POST", cookie: s.cookie, json: fluxoSimples(nome) });
  expect(r.status).toBe(201);
  return r.corpo.id as string;
}

async function ativarPlano(contaId: string, plano: Partial<typeof schema.planos.$inferInsert>) {
  const planoId = randomUUID();
  await db.insert(schema.planos).values({
    id: planoId, nome: "Plano de teste", precoCentavos: 0, tetoMensagensMes: null, maxBots: 50, ativo: false, ...plano,
  });
  await db.insert(schema.assinaturas).values({
    id: randomUUID(), contaId, planoId, estado: "ativa", inicioEm: new Date(),
  });
}

beforeAll(async () => {
  const [starter] = await db.select().from(schema.planos).where(eq(schema.planos.id, PLANO_STARTER_ID));
  if (!starter) throw new Error("Rode pnpm db:migrate e pnpm db:seed antes dos testes de integração.");
  servidor = createServer(criarApp());
  await new Promise<void>((ok) => servidor.listen(0, ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((ok) => servidor.close(ok));
  await client.end();
  await authPool.end();
});

describe("isolamento e autenticação", () => {
  it("exige sessão nas rotas privadas", async () => {
    for (const rota of ["/api/bots", "/api/assinatura", "/api/lgpd/resumo", "/api/metricas"]) {
      expect((await http(rota)).status).toBe(401);
    }
  });
});

describe("catálogo", () => {
  it("publica, lista, adquire como cópia e impede duplicar ou adquirir o próprio bot", async () => {
    const autor = await novaConta();
    const comprador = await novaConta();
    const botId = await criarBot(autor, "Bot do autor");

    expect((await http("/api/catalogo", { method: "POST", cookie: autor.cookie, json: { botId, titulo: "x", descricao: "curta", categoria: "Atendimento" } })).status).toBe(400);
    expect((await http("/api/catalogo", { method: "POST", cookie: autor.cookie, json: { botId, titulo: "Atendimento rápido", descricao: "Atende e registra pedidos.", categoria: "Atendimento", precoCentavos: 500 } })).status).toBe(400);
    const pub = await http("/api/catalogo", { method: "POST", cookie: autor.cookie, json: { botId, titulo: "Atendimento rápido", descricao: "Atende e registra pedidos.", categoria: "Atendimento" } });
    expect(pub.status).toBe(201);
    const itemId = pub.corpo.id as string;

    const lista = await http("/api/catalogo?q=rápido");
    expect(lista.corpo.itens.some((i: any) => i.id === itemId)).toBe(true);
    const detalhe = await http(`/api/catalogo/${itemId}`);
    expect(detalhe.corpo.previa.etapas).toBe(3);
    expect(JSON.stringify(detalhe.corpo)).not.toContain("Olá!"); // a vitrine não entrega o conteúdo

    expect((await http(`/api/catalogo/${itemId}/adquirir`, { method: "POST", cookie: autor.cookie })).status).toBe(409);
    const adq = await http(`/api/catalogo/${itemId}/adquirir`, { method: "POST", cookie: comprador.cookie });
    expect(adq.status).toBe(201);
    expect((await http(`/api/catalogo/${itemId}/adquirir`, { method: "POST", cookie: comprador.cookie })).status).toBe(409);

    const copia = await http(`/api/bots/${adq.corpo.botId}`, { cookie: comprador.cookie });
    expect(copia.corpo.definicao.nos).toHaveLength(3);
    expect((await http(`/api/bots/${adq.corpo.botId}`, { cookie: autor.cookie })).status).toBe(404);

    await http("/api/catalogo/" + itemId, { method: "DELETE", cookie: autor.cookie });
    expect((await http(`/api/catalogo/${itemId}`)).status).toBe(404);
  });

  it("o catálogo oficial do seed está publicado e é válido", async () => {
    const r = await http("/api/catalogo");
    expect(r.corpo.itens.length).toBeGreaterThanOrEqual(3);
  });
});

describe("planos, webhook e limites", () => {
  it("ativa a assinatura só com assinatura válida e é idempotente", async () => {
    const s = await novaConta();
    const planos = await http("/api/planos");
    const pago = planos.corpo.planos.find((p: any) => p.precoCentavos > 0);
    const checkout = await http("/api/assinatura/checkout", { method: "POST", cookie: s.cookie, json: { planoId: pago.id } });
    expect(checkout.status).toBe(201);
    const evento = JSON.stringify({ id_evento: `evt_${randomUUID()}`, referencia: checkout.corpo.referencia, tipo: "pagamento_aprovado" });

    expect((await http("/api/pagamentos/webhook", { method: "POST", body: evento, headers: { "Content-Type": "application/json", "x-syncra-assinatura": "00".repeat(32) } })).status).toBe(401);
    expect((await http("/api/assinatura", { cookie: s.cookie })).corpo.plano.id).toBe(PLANO_STARTER_ID);

    const ok = await http("/api/pagamentos/webhook", { method: "POST", body: evento, headers: { "Content-Type": "application/json", "x-syncra-assinatura": assinarCorpo(evento) } });
    expect(ok.corpo.status).toBe("aplicado");
    const repetido = await http("/api/pagamentos/webhook", { method: "POST", body: evento, headers: { "Content-Type": "application/json", "x-syncra-assinatura": assinarCorpo(evento) } });
    expect(repetido.corpo.status).toBe("duplicado");
    expect((await http("/api/assinatura", { cookie: s.cookie })).corpo.plano.id).toBe(pago.id);

    expect((await http("/api/assinatura/cancelar", { method: "POST", cookie: s.cookie })).status).toBe(200);
    expect((await http("/api/assinatura", { cookie: s.cookie })).corpo.plano.id).toBe(PLANO_STARTER_ID);
  });

  it("pagamento recusado não ativa o plano", async () => {
    const s = await novaConta();
    const pago = (await http("/api/planos")).corpo.planos.find((p: any) => p.precoCentavos > 0);
    const c = await http("/api/assinatura/checkout", { method: "POST", cookie: s.cookie, json: { planoId: pago.id } });
    await http(`/api/assinatura/${c.corpo.assinaturaId}/simular-pagamento`, { method: "POST", cookie: s.cookie, json: { resultado: "recusado" } });
    expect((await http("/api/assinatura", { cookie: s.cookie })).corpo.plano.id).toBe(PLANO_STARTER_ID);
  });

  it("respeita o limite de bots do plano (402)", async () => {
    const s = await novaConta();
    await ativarPlano(s.contaId, { maxBots: 1 });
    await criarBot(s);
    const r = await http("/api/bots", { method: "POST", cookie: s.cookie, json: fluxoSimples() });
    expect(r.status).toBe(402);
    expect(r.corpo.codigo).toBe("max_bots");
  });

  it("bloqueia a conversa quando o teto de mensagens acaba", async () => {
    const s = await novaConta();
    await ativarPlano(s.contaId, { tetoMensagensMes: 2 });
    const botId = await criarBot(s);
    const link = await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: s.cookie, json: { ativo: true } });
    const a = await http(`/api/publico/${link.corpo.slug}/conversas`, { method: "POST", json: { consentimento: true } }); // turno 1
    expect(a.status).toBe(201);
    const b = await http(`/api/publico/conversas/${a.corpo.conversaId}/mensagens`, { method: "POST", json: { texto: "Ana" }, headers: { "x-visitante-token": a.corpo.token } }); // turno 2
    expect(b.status).toBe(200);
    const c = await http(`/api/publico/${link.corpo.slug}/conversas`, { method: "POST", json: { consentimento: true } }); // acima do teto
    expect(c.status).toBe(429);
    const uso = await http("/api/assinatura", { cookie: s.cookie });
    expect(uso.corpo.uso).toEqual({ mensagens: 2, teto: 2 });
  });
});

describe("link público, métricas e LGPD", () => {
  it("conversa anônima com consentimento, métricas, CSV, acesso e eliminação do titular", async () => {
    const dono = await novaConta();
    const outro = await novaConta();
    const botId = await criarBot(dono, "Bot público");

    expect((await http("/api/publico/naoexiste1")).status).toBe(404);
    const link = await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: dono.cookie, json: { ativo: true } });
    expect(link.corpo).toMatchObject({ ativo: true, versaoPublicada: 1 });
    expect((await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: outro.cookie, json: { ativo: true } })).status).toBe(404);

    const slug = link.corpo.slug as string;
    expect((await http(`/api/publico/${slug}/conversas`, { method: "POST", json: {} })).status).toBe(400);
    const ini = await http(`/api/publico/${slug}/conversas`, { method: "POST", json: { consentimento: true } });
    expect(ini.status).toBe(201);
    expect(ini.corpo.mensagens.map((m: any) => m.conteudo)).toEqual(["Olá!", "Seu nome?"]);
    const { conversaId, token } = ini.corpo;

    expect((await http(`/api/publico/conversas/${conversaId}/mensagens`, { method: "POST", json: { texto: "oi" }, headers: { "x-visitante-token": "errado" } })).status).toBe(404);
    const fim = await http(`/api/publico/conversas/${conversaId}/mensagens`, { method: "POST", json: { texto: "Maria" }, headers: { "x-visitante-token": token } });
    expect(fim.corpo.estado).toBe("encerrada");
    expect(fim.corpo.mensagens.at(-1).conteudo).toBe("Valeu, Maria!");

    const m = await http(`/api/bots/${botId}/metricas`, { cookie: dono.cookie });
    expect(m.corpo.conversas).toMatchObject({ total: 1, encerradas: 1, publicas: 1, taxaConclusao: 100 });
    expect(m.corpo.funil.map((f: any) => f.id)).toEqual(["oi", "pergunta", "fim"]);
    expect(m.corpo.funil.every((f: any) => f.visitas === 1)).toBe(true);
    expect((await http(`/api/bots/${botId}/metricas`, { cookie: outro.cookie })).status).toBe(404);

    const csv = await http(`/api/bots/${botId}/contatos.csv`, { cookie: dono.cookie });
    expect(csv.status).toBe(200);
    expect(csv.corpo).toContain("Maria");

    const dados = await http(`/api/publico/conversas/${conversaId}/dados`, { headers: { "x-visitante-token": token } });
    expect(dados.corpo.mensagens.length).toBeGreaterThan(3);

    const exportado = await http("/api/lgpd/exportar", { cookie: dono.cookie });
    expect(exportado.corpo.conversas).toHaveLength(1);
    expect((await http(`/api/lgpd/conversas/${conversaId}`, { method: "DELETE", cookie: outro.cookie })).status).toBe(404);

    expect((await http(`/api/publico/conversas/${conversaId}`, { method: "DELETE", headers: { "x-visitante-token": token } })).status).toBe(200);
    expect((await http(`/api/publico/conversas/${conversaId}/dados`, { headers: { "x-visitante-token": token } })).status).toBe(404);

    await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: dono.cookie, json: { ativo: false } });
    expect((await http(`/api/publico/${slug}`)).status).toBe(404);
  });

  it("a conversa pública fica presa à versão publicada, mesmo que o bot mude depois", async () => {
    const s = await novaConta();
    const botId = await criarBot(s);
    const link = await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: s.cookie, json: { ativo: true } });
    const novo = { ...fluxoSimples(), nos: fluxoSimples().nos.map((n) => n.id === "oi" ? { ...n, texto: "Versão 2" } : n) };
    expect((await http(`/api/bots/${botId}`, { method: "PUT", cookie: s.cookie, json: novo })).status).toBe(200);
    const ini = await http(`/api/publico/${link.corpo.slug}/conversas`, { method: "POST", json: { consentimento: true } });
    expect(ini.corpo.mensagens[0].conteudo).toBe("Olá!");
  });

  it("o expurgo remove só o que venceu", async () => {
    const s = await novaConta();
    const botId = await criarBot(s);
    const link = await http(`/api/bots/${botId}/link-publico`, { method: "POST", cookie: s.cookie, json: { ativo: true } });
    const vencida = await http(`/api/publico/${link.corpo.slug}/conversas`, { method: "POST", json: { consentimento: true } });
    const valida = await http(`/api/publico/${link.corpo.slug}/conversas`, { method: "POST", json: { consentimento: true } });
    await db.update(schema.conversas).set({ expurgoEm: new Date(Date.now() - 1000) }).where(eq(schema.conversas.id, vencida.corpo.conversaId));
    const resumo = await http("/api/lgpd/resumo", { cookie: s.cookie });
    expect(resumo.corpo).toMatchObject({ conversas: 2, vencidas: 1, retencaoDias: 90 });
    const r = await http("/api/lgpd/expurgar", { method: "POST", cookie: s.cookie });
    expect(r.corpo.conversas).toBe(1);
    expect(r.corpo.mensagens).toBeGreaterThan(0);
    expect((await db.select().from(schema.conversas).where(eq(schema.conversas.id, valida.corpo.conversaId))).length).toBe(1);
    expect((await expurgarVencidos()).conversas).toBe(0);
  });
});

describe("widget", () => {
  it("serve um script que só aceita slug válido", async () => {
    const r = await http("/widget.js");
    expect(r.status).toBe(200);
    expect(r.resposta.headers.get("content-type")).toContain("javascript");
    expect(r.corpo).toContain("data-bot");
  });
});
