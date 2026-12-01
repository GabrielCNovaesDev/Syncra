import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { validarDefinicao, type DefinicaoBot } from "@syncra/shared";
import { contextoDaConta } from "./contexto.js";
import { db } from "./db/client.js";
import { bots, botVersoes, conversas, mensagens } from "./db/schema.js";
import { rota as rotaBase, uuidDaRota } from "./http.js";

export const metricasBotRouter: Router = Router({ mergeParams: true });
export const metricasContaRouter: Router = Router();
const rota = (fn: (req: Request, res: Response) => Promise<void>) => rotaBase("metricas", fn);

export type NoMetrica = { id: string; tipo: string; visitas: number; abandonos: number };

/** Junta contagens do banco com a ordem das etapas do fluxo. Função pura, testável. */
export function montarFunil(
  nos: { id: string; tipo: string }[],
  visitas: Map<string, number>,
  abandonos: Map<string, number>,
): NoMetrica[] {
  return nos.map((no) => ({
    id: no.id, tipo: no.tipo,
    visitas: visitas.get(no.id) ?? 0, abandonos: abandonos.get(no.id) ?? 0,
  }));
}

export function taxa(parte: number, total: number): number {
  return total === 0 ? 0 : Math.round((parte / total) * 1000) / 10;
}

async function definicaoMaisRecente(botId: string): Promise<DefinicaoBot | null> {
  const [versao] = await db.select().from(botVersoes).where(eq(botVersoes.botId, botId))
    .orderBy(desc(botVersoes.numero)).limit(1);
  if (!versao) return null;
  const validacao = validarDefinicao(versao.definicao);
  return validacao.ok ? validacao.definicao : null;
}

metricasBotRouter.get("/metricas", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const botId = uuidDaRota(req);
  if (!botId) { res.sendStatus(404); return; }
  const [bot] = await db.select().from(bots).where(and(
    eq(bots.id, botId), eq(bots.contaId, contexto.conta.id), isNull(bots.excluidoEm))).limit(1);
  if (!bot) { res.sendStatus(404); return; }

  const [geral] = await db.select({
    total: sql<number>`count(*)::int`,
    encerradas: sql<number>`count(*) filter (where ${conversas.estado} = 'encerrada')::int`,
    ativas: sql<number>`count(*) filter (where ${conversas.estado} in ('ativa','aguardando_entrada'))::int`,
    publicas: sql<number>`count(*) filter (where ${conversas.origem} = 'publico')::int`,
    duracaoMedia: sql<number | null>`avg(extract(epoch from (${conversas.encerradaEm} - ${conversas.iniciadaEm}))) filter (where ${conversas.encerradaEm} is not null)`,
  }).from(conversas).where(eq(conversas.botId, botId));

  const [msgs] = await db.select({ total: sql<number>`count(*)::int` })
    .from(mensagens).innerJoin(conversas, eq(mensagens.conversaId, conversas.id))
    .where(eq(conversas.botId, botId));

  const visitasLinhas = await db.select({
    noId: mensagens.noId, total: sql<number>`count(distinct ${mensagens.conversaId})::int`,
  }).from(mensagens).innerJoin(conversas, eq(mensagens.conversaId, conversas.id))
    .where(eq(conversas.botId, botId)).groupBy(mensagens.noId);
  const abandonoLinhas = await db.select({
    noId: conversas.noAtual, total: sql<number>`count(*)::int`,
  }).from(conversas).where(and(eq(conversas.botId, botId), sql`${conversas.estado} <> 'encerrada'`))
    .groupBy(conversas.noAtual);

  const porDia = await db.select({
    dia: sql<string>`to_char(date_trunc('day', ${conversas.iniciadaEm}), 'YYYY-MM-DD')`,
    total: sql<number>`count(*)::int`,
  }).from(conversas).where(and(eq(conversas.botId, botId), sql`${conversas.iniciadaEm} >= now() - interval '30 days'`))
    .groupBy(sql`1`).orderBy(sql`1`);

  const definicao = await definicaoMaisRecente(botId);
  const funil = montarFunil(
    definicao?.nos.map((no) => ({ id: no.id, tipo: no.tipo })) ?? [],
    new Map(visitasLinhas.filter((l) => l.noId).map((l) => [l.noId as string, l.total])),
    new Map(abandonoLinhas.filter((l) => l.noId).map((l) => [l.noId as string, l.total])),
  );
  const total = geral?.total ?? 0;
  res.json({
    bot: { id: bot.id, nome: bot.nome },
    conversas: {
      total, encerradas: geral?.encerradas ?? 0, ativas: geral?.ativas ?? 0, publicas: geral?.publicas ?? 0,
      taxaConclusao: taxa(geral?.encerradas ?? 0, total),
      duracaoMediaSegundos: geral?.duracaoMedia == null ? null : Math.round(Number(geral.duracaoMedia)),
    },
    mensagens: { total: msgs?.total ?? 0, porConversa: total === 0 ? 0 : Math.round(((msgs?.total ?? 0) / total) * 10) / 10 },
    funil, porDia,
  });
}));

function celulaCsv(valor: unknown): string {
  let texto = valor == null ? "" : typeof valor === "string" ? valor : JSON.stringify(valor);
  // Planilhas executam células que começam com estes caracteres: neutraliza.
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

export function montarCsv(chaves: string[], linhas: { data: string; estado: string; origem: string; variaveis: Record<string, unknown> }[]) {
  const cabecalho = ["data", "estado", "origem", ...chaves].map(celulaCsv).join(",");
  const corpo = linhas.map((l) => [l.data, l.estado, l.origem, ...chaves.map((c) => l.variaveis[c])].map(celulaCsv).join(","));
  return [cabecalho, ...corpo].join("\r\n") + "\r\n";
}

metricasBotRouter.get("/contatos.csv", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const botId = uuidDaRota(req);
  if (!botId) { res.sendStatus(404); return; }
  const [bot] = await db.select().from(bots).where(and(
    eq(bots.id, botId), eq(bots.contaId, contexto.conta.id), isNull(bots.excluidoEm))).limit(1);
  if (!bot) { res.sendStatus(404); return; }
  const definicao = await definicaoMaisRecente(botId);
  const chaves = definicao?.variaveis.map((v) => v.chave) ?? [];
  const lista = await db.select().from(conversas).where(eq(conversas.botId, botId)).orderBy(desc(conversas.iniciadaEm)).limit(5000);
  const csv = montarCsv(chaves, lista.map((c) => ({
    data: c.iniciadaEm.toISOString(), estado: c.estado, origem: c.origem,
    variaveis: (c.variaveis ?? {}) as Record<string, unknown>,
  })));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="contatos.csv"');
  res.send("﻿" + csv);
}));

metricasContaRouter.get("/", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const [linha] = await db.select({
    conversas: sql<number>`count(*)::int`,
    encerradas: sql<number>`count(*) filter (where ${conversas.estado} = 'encerrada')::int`,
    ultimaSemana: sql<number>`count(*) filter (where ${conversas.iniciadaEm} >= now() - interval '7 days')::int`,
  }).from(conversas).innerJoin(bots, eq(conversas.botId, bots.id)).where(eq(bots.contaId, contexto.conta.id));
  res.json({
    conversas: linha?.conversas ?? 0, ultimaSemana: linha?.ultimaSemana ?? 0,
    taxaConclusao: taxa(linha?.encerradas ?? 0, linha?.conversas ?? 0),
  });
}));
