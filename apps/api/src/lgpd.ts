import { and, asc, count, eq, inArray, isNull, lte, min, sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { contextoDaConta } from "./contexto.js";
import { db } from "./db/client.js";
import { bots, botVersoes, conversas, mensagens } from "./db/schema.js";
import { rota as rotaBase, uuidDaRota } from "./http.js";

export const lgpdRouter: Router = Router();
const rota = (fn: (req: Request, res: Response) => Promise<void>) => rotaBase("lgpd", fn);

export const RETENCAO_DIAS = 90;

/** Apaga o conteúdo das conversas cuja retenção venceu. `contaId` limita o alcance (uso manual no painel). */
export async function expurgarVencidos(agora = new Date(), contaId?: string) {
  return db.transaction(async (tx) => {
    const filtro = contaId
      ? and(lte(conversas.expurgoEm, agora), inArray(conversas.botId,
        tx.select({ id: bots.id }).from(bots).where(eq(bots.contaId, contaId))))
      : lte(conversas.expurgoEm, agora);
    const vencidas = await tx.select({ id: conversas.id }).from(conversas).where(filtro);
    if (vencidas.length === 0) return { conversas: 0, mensagens: 0 };
    const ids = vencidas.map((c) => c.id);
    const apagadas = await tx.delete(mensagens).where(inArray(mensagens.conversaId, ids)).returning({ id: mensagens.id });
    await tx.delete(conversas).where(inArray(conversas.id, ids));
    return { conversas: ids.length, mensagens: apagadas.length };
  });
}

export function agendarExpurgo(intervaloMs = 60 * 60 * 1000) {
  const executar = () => expurgarVencidos().then((r) => {
    if (r.conversas > 0) console.log(`Expurgo LGPD: ${r.conversas} conversas e ${r.mensagens} mensagens removidas.`);
  }).catch((erro) => console.error("Falha no expurgo LGPD:", erro));
  void executar();
  const timer = setInterval(executar, intervaloMs);
  timer.unref();
  return timer;
}

lgpdRouter.get("/resumo", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const doConta = eq(bots.contaId, contexto.conta.id);
  const [linha] = await db.select({
    conversas: count(),
    comConsentimento: sql<number>`count(${conversas.consentimentoEm})::int`,
    proximoExpurgo: min(conversas.expurgoEm),
    vencidas: sql<number>`count(*) filter (where ${conversas.expurgoEm} <= now())::int`,
  }).from(conversas).innerJoin(bots, eq(conversas.botId, bots.id)).where(doConta);
  res.json({
    retencaoDias: RETENCAO_DIAS,
    conversas: linha?.conversas ?? 0,
    comConsentimento: linha?.comConsentimento ?? 0,
    vencidas: linha?.vencidas ?? 0,
    proximoExpurgo: linha?.proximoExpurgo ?? null,
  });
}));

/** Portabilidade: tudo que a conta guarda, num único arquivo JSON. */
lgpdRouter.get("/exportar", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const contaId = contexto.conta.id;
  const meusBots = await db.select().from(bots).where(and(eq(bots.contaId, contaId), isNull(bots.excluidoEm)));
  const ids = meusBots.map((b) => b.id);
  const versoes = ids.length ? await db.select().from(botVersoes).where(inArray(botVersoes.botId, ids)).orderBy(asc(botVersoes.numero)) : [];
  const lista = ids.length ? await db.select().from(conversas).where(inArray(conversas.botId, ids)) : [];
  const msgs = lista.length
    ? await db.select().from(mensagens).where(inArray(mensagens.conversaId, lista.map((c) => c.id))).orderBy(asc(mensagens.criadaEm))
    : [];
  res.setHeader("Content-Disposition", 'attachment; filename="syncra-meus-dados.json"');
  res.json({
    exportadoEm: new Date().toISOString(),
    conta: { id: contaId, nome: contexto.conta.nome },
    usuario: { nome: contexto.usuario.nome, email: contexto.usuario.email },
    bots: meusBots.map((b) => ({
      id: b.id, nome: b.nome, criadoEm: b.criadoEm,
      versoes: versoes.filter((v) => v.botId === b.id).map((v) => ({ numero: v.numero, criadoEm: v.criadoEm, definicao: v.definicao })),
    })),
    conversas: lista.map((c) => ({
      id: c.id, botId: c.botId, origem: c.origem, estado: c.estado, iniciadaEm: c.iniciadaEm,
      consentimentoEm: c.consentimentoEm, expurgoEm: c.expurgoEm, variaveis: c.variaveis,
      mensagens: msgs.filter((m) => m.conversaId === c.id).map((m) => ({ papel: m.papel, conteudo: m.conteudo, criadaEm: m.criadaEm })),
    })),
  });
}));

lgpdRouter.delete("/conversas/:id", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const apagada = await db.transaction(async (tx) => {
    const [linha] = await tx.select({ id: conversas.id }).from(conversas)
      .innerJoin(bots, eq(conversas.botId, bots.id))
      .where(and(eq(conversas.id, id), eq(bots.contaId, contexto.conta.id))).limit(1);
    if (!linha) return false;
    await tx.delete(mensagens).where(eq(mensagens.conversaId, id));
    await tx.delete(conversas).where(eq(conversas.id, id));
    return true;
  });
  if (!apagada) { res.sendStatus(404); return; }
  res.json({ ok: true });
}));

lgpdRouter.post("/expurgar", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  res.json(await expurgarVencidos(new Date(), contexto.conta.id));
}));
