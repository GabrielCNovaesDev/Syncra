import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "./db/client.js";
import { assinaturas, bots, consumos, planos } from "./db/schema.js";

export const PLANO_STARTER_ID = "11111111-1111-4111-8111-111111111111";

export class ErroLimite extends Error {
  constructor(mensagem: string, readonly codigo: "teto_mensagens" | "max_bots") {
    super(mensagem);
    this.name = "ErroLimite";
  }
}

export type PlanoAtivo = typeof planos.$inferSelect;

/** Plano vigente da conta: assinatura ativa ou, na falta dela, o Starter. */
export async function planoDaConta(contaId: string, agora = new Date()) {
  const [ativa] = await db
    .select({ plano: planos, assinaturaId: assinaturas.id, inicioEm: assinaturas.inicioEm })
    .from(assinaturas)
    .innerJoin(planos, eq(assinaturas.planoId, planos.id))
    .where(and(
      eq(assinaturas.contaId, contaId), eq(assinaturas.estado, "ativa"),
      or(isNull(assinaturas.fimEm), gt(assinaturas.fimEm, agora)),
    ))
    .orderBy(sql`${assinaturas.inicioEm} desc`)
    .limit(1);
  if (ativa) return { plano: ativa.plano, assinaturaId: ativa.assinaturaId };
  const [starter] = await db.select().from(planos).where(eq(planos.id, PLANO_STARTER_ID)).limit(1);
  if (!starter) throw new Error("Plano Starter não encontrado. Rode pnpm db:seed.");
  return { plano: starter, assinaturaId: null as string | null };
}

/** Primeiro dia do mês (UTC) no formato aceito pela coluna `date`. */
export function periodoDoMes(agora = new Date()): string {
  return `${agora.getUTCFullYear()}-${String(agora.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export async function usoDoMes(contaId: string, agora = new Date()): Promise<number> {
  const [linha] = await db
    .select({ total: sql<number>`coalesce(sum(${consumos.mensagens}), 0)::int` })
    .from(consumos)
    .where(and(eq(consumos.contaId, contaId), eq(consumos.periodo, periodoDoMes(agora))));
  return linha?.total ?? 0;
}

export function excedeTeto(uso: number, teto: number | null): boolean {
  return teto !== null && uso >= teto;
}

/** Invariante do projeto: o teto é checado antes de executar o turno. */
export async function verificarTeto(contaId: string) {
  const { plano } = await planoDaConta(contaId);
  const uso = await usoDoMes(contaId);
  if (excedeTeto(uso, plano.tetoMensagensMes)) {
    throw new ErroLimite(
      `O teto de ${plano.tetoMensagensMes} mensagens do plano ${plano.nome} foi atingido neste mês.`,
      "teto_mensagens",
    );
  }
}

export async function registrarConsumo(contaId: string, botId: string, agora = new Date()) {
  await db.insert(consumos).values({
    id: crypto.randomUUID(), contaId, botId, periodo: periodoDoMes(agora), mensagens: 1,
  }).onConflictDoUpdate({
    target: [consumos.botId, consumos.periodo],
    set: { mensagens: sql`${consumos.mensagens} + 1` },
  });
}

export async function verificarLimiteDeBots(contaId: string) {
  const { plano } = await planoDaConta(contaId);
  const [linha] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(bots).where(and(eq(bots.contaId, contaId), isNull(bots.excluidoEm)));
  if ((linha?.total ?? 0) >= plano.maxBots) {
    throw new ErroLimite(
      `O plano ${plano.nome} permite até ${plano.maxBots} bots. Mude de plano para criar mais.`,
      "max_bots",
    );
  }
}
