import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { contextoDaConta } from "./contexto.js";
import { db } from "./db/client.js";
import { assinaturas, bots, eventosPagamento, planos } from "./db/schema.js";
import { erroJson, rota as rotaBase, uuidDaRota } from "./http.js";
import { periodoDoMes, planoDaConta, usoDoMes } from "./limites.js";

export const planosRouter: Router = Router();
export const assinaturaRouter: Router = Router();
export const pagamentosRouter: Router = Router();
const rota = (fn: (req: Request, res: Response) => Promise<void>) => rotaBase("assinatura", fn);

export type TipoEventoPagamento = "pagamento_aprovado" | "pagamento_recusado" | "assinatura_cancelada";
const TIPOS: TipoEventoPagamento[] = ["pagamento_aprovado", "pagamento_recusado", "assinatura_cancelada"];

export function segredoDoWebhook(): string {
  const segredo = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!segredo) throw new Error("MERCADOPAGO_WEBHOOK_SECRET não configurado.");
  return segredo;
}

export function assinarCorpo(corpo: string | Buffer, segredo = segredoDoWebhook()): string {
  return createHmac("sha256", segredo).update(corpo).digest("hex");
}

export function assinaturaValida(corpo: Buffer, recebida: string | undefined, segredo = segredoDoWebhook()) {
  if (!recebida) return false;
  const esperada = Buffer.from(assinarCorpo(corpo, segredo), "hex");
  const informada = Buffer.from(recebida, "hex");
  return esperada.length === informada.length && timingSafeEqual(esperada, informada);
}

export type EventoPagamento = { id_evento: string; referencia: string; tipo: TipoEventoPagamento };

/**
 * Aplica um evento do gateway. O `id_evento` é único no banco: reenviar o
 * mesmo evento não altera nada (idempotência exigida pelo contrato de dados).
 */
export async function processarEventoPagamento(evento: EventoPagamento) {
  return db.transaction(async (tx) => {
    const [assinatura] = await tx.select().from(assinaturas)
      .where(eq(assinaturas.referenciaExterna, evento.referencia)).for("update").limit(1);
    if (!assinatura) return { status: "desconhecida" as const };
    const inserido = await tx.insert(eventosPagamento).values({
      id: randomUUID(), assinaturaId: assinatura.id, tipo: evento.tipo,
      payload: evento, idEventoExterno: evento.id_evento, recebidoEm: new Date(),
    }).onConflictDoNothing({ target: eventosPagamento.idEventoExterno }).returning({ id: eventosPagamento.id });
    if (inserido.length === 0) return { status: "duplicado" as const, assinaturaId: assinatura.id };

    const agora = new Date();
    if (evento.tipo === "pagamento_aprovado") {
      if (assinatura.estado === "pendente") {
        await tx.update(assinaturas).set({ estado: "cancelada", fimEm: agora }).where(and(
          eq(assinaturas.contaId, assinatura.contaId), eq(assinaturas.estado, "ativa"),
          ne(assinaturas.id, assinatura.id),
        ));
        await tx.update(assinaturas).set({ estado: "ativa", inicioEm: agora, fimEm: null })
          .where(eq(assinaturas.id, assinatura.id));
      }
    } else if (evento.tipo === "pagamento_recusado") {
      if (assinatura.estado === "pendente") {
        await tx.update(assinaturas).set({ estado: "recusada", fimEm: agora })
          .where(eq(assinaturas.id, assinatura.id));
      }
    } else if (assinatura.estado === "ativa") {
      await tx.update(assinaturas).set({ estado: "cancelada", fimEm: agora })
        .where(eq(assinaturas.id, assinatura.id));
    }
    return { status: "aplicado" as const, assinaturaId: assinatura.id };
  });
}

planosRouter.get("/", rota(async (_req, res) => {
  const lista = await db.select().from(planos).where(eq(planos.ativo, true)).orderBy(planos.precoCentavos);
  res.json({ planos: lista });
}));

assinaturaRouter.get("/", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const contaId = contexto.conta.id;
  const { plano, assinaturaId } = await planoDaConta(contaId);
  const [botsUsados] = await db.select({ total: sql<number>`count(*)::int` })
    .from(bots).where(and(eq(bots.contaId, contaId), isNull(bots.excluidoEm)));
  const pendentes = await db.select({ id: assinaturas.id, planoId: assinaturas.planoId })
    .from(assinaturas).where(and(eq(assinaturas.contaId, contaId), eq(assinaturas.estado, "pendente")));
  res.json({
    plano, assinaturaId, periodo: periodoDoMes(),
    uso: { mensagens: await usoDoMes(contaId), teto: plano.tetoMensagensMes },
    bots: { usados: botsUsados?.total ?? 0, max: plano.maxBots },
    pendentes,
  });
}));

assinaturaRouter.post("/checkout", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const planoId = req.body?.planoId;
  if (typeof planoId !== "string") { erroJson(res, 400, "Plano inválido."); return; }
  const [plano] = await db.select().from(planos).where(and(eq(planos.id, planoId), eq(planos.ativo, true))).limit(1);
  if (!plano) { erroJson(res, 404, "Plano não encontrado."); return; }
  const atual = await planoDaConta(contexto.conta.id);
  if (atual.plano.id === plano.id) { erroJson(res, 409, "Este já é o plano atual da conta."); return; }
  const id = randomUUID();
  const referencia = `sandbox_${randomUUID()}`;
  await db.insert(assinaturas).values({
    id, contaId: contexto.conta.id, planoId: plano.id, estado: "pendente",
    referenciaExterna: referencia, inicioEm: new Date(),
  });
  res.status(201).json({ assinaturaId: id, referencia, plano, valorCentavos: plano.precoCentavos });
}));

/** Sandbox: o servidor aplica o mesmo evento que o gateway enviaria ao webhook (mesma função, mesma idempotência). */
assinaturaRouter.post("/:id/simular-pagamento", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const [assinatura] = await db.select().from(assinaturas)
    .where(and(eq(assinaturas.id, id), eq(assinaturas.contaId, contexto.conta.id))).limit(1);
  if (!assinatura?.referenciaExterna) { res.sendStatus(404); return; }
  const resultado = req.body?.resultado === "recusado" ? "pagamento_recusado" : "pagamento_aprovado";
  const evento: EventoPagamento = {
    id_evento: `evt_${randomUUID()}`, referencia: assinatura.referenciaExterna, tipo: resultado,
  };
  res.json(await processarEventoPagamento(evento));
}));

assinaturaRouter.post("/cancelar", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const { assinaturaId } = await planoDaConta(contexto.conta.id);
  if (!assinaturaId) { erroJson(res, 409, "A conta já está no plano gratuito."); return; }
  await db.update(assinaturas).set({ estado: "cancelada", fimEm: new Date() })
    .where(and(eq(assinaturas.id, assinaturaId), eq(assinaturas.contaId, contexto.conta.id)));
  res.json({ ok: true });
}));

pagamentosRouter.post("/webhook", rota(async (req, res) => {
  const bruto = (req as Request & { rawBody?: Buffer }).rawBody;
  const assinatura = req.header("x-syncra-assinatura");
  if (!bruto || !assinaturaValida(bruto, assinatura)) { res.sendStatus(401); return; }
  const { id_evento, referencia, tipo } = req.body ?? {};
  if (typeof id_evento !== "string" || typeof referencia !== "string" || !TIPOS.includes(tipo)) {
    erroJson(res, 400, "Evento inválido."); return;
  }
  const resultado = await processarEventoPagamento({ id_evento, referencia, tipo });
  if (resultado.status === "desconhecida") { res.sendStatus(404); return; }
  res.json(resultado);
}));
