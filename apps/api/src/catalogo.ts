import { randomUUID } from "node:crypto";
import { and, desc, eq, ilike, isNull, sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { validarDefinicao, type DefinicaoBot } from "@syncra/shared";
import { contextoDaConta } from "./contexto.js";
import { db } from "./db/client.js";
import { aquisicoes, bots, botVersoes, catalogoItens, contas } from "./db/schema.js";
import { erroJson, rota as rotaBase, uuidDaRota } from "./http.js";
import { verificarLimiteDeBots } from "./limites.js";

export const catalogoRouter: Router = Router();
const rota = (fn: (req: Request, res: Response) => Promise<void>) => rotaBase("catalogo", fn);

export const CATEGORIAS = ["Atendimento", "Saúde", "Educação", "Vendas", "Serviços", "Eventos", "Outros"] as const;

/** O que a vitrine pode mostrar sem entregar o conteúdo do bot: tipos de etapa e ligações. */
export function previaDoFluxo(definicao: DefinicaoBot) {
  const porTipo: Record<string, number> = {};
  for (const no of definicao.nos) porTipo[no.tipo] = (porTipo[no.tipo] ?? 0) + 1;
  return {
    etapas: definicao.nos.length,
    por_tipo: porTipo,
    variaveis: definicao.variaveis.length,
    usa_ia: definicao.nos.some((no) => no.tipo === "ia"),
    nos: definicao.nos.map((no) => ({ id: no.id, tipo: no.tipo })),
    conexoes: definicao.conexoes.map((c) => ({ de: c.de, para: c.para })),
    posicoes: definicao.metadados_editor?.posicoes ?? null,
  };
}

const itemBase = {
  id: catalogoItens.id, titulo: catalogoItens.titulo, descricao: catalogoItens.descricao,
  categoria: catalogoItens.categoria, precoCentavos: catalogoItens.precoCentavos,
  publicadoEm: catalogoItens.publicadoEm, versao: botVersoes.numero,
  autor: contas.nome, autorContaId: catalogoItens.autorContaId,
  aquisicoes: sql<number>`(select count(*)::int from ${aquisicoes} where ${aquisicoes.catalogoItemId} = ${catalogoItens.id})`,
};

catalogoRouter.get("/", rota(async (req, res) => {
  const busca = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const categoria = typeof req.query.categoria === "string" ? req.query.categoria : "";
  const condicoes = [eq(catalogoItens.publicado, true)];
  if (busca) condicoes.push(ilike(catalogoItens.titulo, `%${busca.replace(/[%_]/g, "")}%`));
  if (categoria) condicoes.push(eq(catalogoItens.categoria, categoria));
  const itens = await db.select(itemBase).from(catalogoItens)
    .innerJoin(botVersoes, eq(catalogoItens.botVersaoId, botVersoes.id))
    .leftJoin(contas, eq(catalogoItens.autorContaId, contas.id))
    .where(and(...condicoes)).orderBy(desc(catalogoItens.publicadoEm)).limit(100);
  res.json({ itens: itens.map(({ autorContaId: _a, ...item }) => item), categorias: CATEGORIAS });
}));

/** Itens que a conta logada publicou e os que já adquiriu (para marcar a vitrine). */
catalogoRouter.get("/minha-conta", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const publicados = await db.select({ id: catalogoItens.id, botVersaoId: catalogoItens.botVersaoId })
    .from(catalogoItens).where(and(
      eq(catalogoItens.autorContaId, contexto.conta.id), eq(catalogoItens.publicado, true)));
  const adquiridos = await db.select({ itemId: aquisicoes.catalogoItemId, botId: aquisicoes.botGeradoId })
    .from(aquisicoes).where(eq(aquisicoes.contaId, contexto.conta.id));
  res.json({ publicados, adquiridos });
}));

catalogoRouter.get("/:id", rota(async (req, res) => {
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const [item] = await db.select({ ...itemBase, definicao: botVersoes.definicao })
    .from(catalogoItens)
    .innerJoin(botVersoes, eq(catalogoItens.botVersaoId, botVersoes.id))
    .leftJoin(contas, eq(catalogoItens.autorContaId, contas.id))
    .where(and(eq(catalogoItens.id, id), eq(catalogoItens.publicado, true))).limit(1);
  if (!item) { res.sendStatus(404); return; }
  const validacao = validarDefinicao(item.definicao);
  if (!validacao.ok) { erroJson(res, 409, "O item publicado está inválido."); return; }
  const { definicao: _d, autorContaId: _a, ...resto } = item;
  res.json({ ...resto, previa: previaDoFluxo(validacao.definicao) });
}));

catalogoRouter.post("/", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const { botId, numero, titulo, descricao, categoria, precoCentavos } = req.body ?? {};
  if (typeof botId !== "string" || !/^[0-9a-f-]{36}$/i.test(botId)) { erroJson(res, 400, "Bot inválido."); return; }
  if (typeof titulo !== "string" || titulo.trim().length < 3 || titulo.length > 80) {
    erroJson(res, 400, "O título precisa ter de 3 a 80 caracteres."); return;
  }
  if (typeof descricao !== "string" || descricao.trim().length < 10 || descricao.length > 600) {
    erroJson(res, 400, "A descrição precisa ter de 10 a 600 caracteres."); return;
  }
  if (!CATEGORIAS.includes(categoria)) { erroJson(res, 400, "Categoria inválida."); return; }
  // A cobrança por bot depende do split do Mercado Pago (fora desta fase): por ora o catálogo é gratuito.
  if (precoCentavos !== undefined && precoCentavos !== 0) {
    erroJson(res, 400, "Nesta fase os bots do catálogo são gratuitos. A venda entra com o split do Mercado Pago."); return;
  }
  const [bot] = await db.select().from(bots).where(and(
    eq(bots.id, botId), eq(bots.contaId, contexto.conta.id), isNull(bots.excluidoEm))).limit(1);
  if (!bot) { res.sendStatus(404); return; }
  const filtroVersao = Number.isInteger(numero)
    ? eq(botVersoes.numero, numero) : undefined;
  const [versao] = await db.select().from(botVersoes)
    .where(and(eq(botVersoes.botId, bot.id), filtroVersao))
    .orderBy(desc(botVersoes.numero)).limit(1);
  if (!versao) { res.sendStatus(404); return; }
  const validacao = validarDefinicao(versao.definicao);
  if (!validacao.ok) { erroJson(res, 400, "Só é possível publicar uma versão válida."); return; }
  const agora = new Date();
  const [existente] = await db.select({ id: catalogoItens.id }).from(catalogoItens)
    .where(eq(catalogoItens.botVersaoId, versao.id)).limit(1);
  const id = existente?.id ?? randomUUID();
  const dados = {
    titulo: titulo.trim(), descricao: descricao.trim(), categoria, precoCentavos: 0,
    publicado: true, publicadoEm: agora, autorContaId: contexto.conta.id,
  };
  await db.transaction(async (tx) => {
    if (existente) await tx.update(catalogoItens).set(dados).where(eq(catalogoItens.id, id));
    else await tx.insert(catalogoItens).values({ id, botVersaoId: versao.id, ...dados });
    await tx.update(botVersoes).set({ publicadaEm: agora }).where(eq(botVersoes.id, versao.id));
  });
  res.status(existente ? 200 : 201).json({ id, versao: versao.numero });
}));

catalogoRouter.delete("/:id", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const removidos = await db.update(catalogoItens).set({ publicado: false }).where(and(
    eq(catalogoItens.id, id), eq(catalogoItens.autorContaId, contexto.conta.id),
  )).returning({ id: catalogoItens.id });
  if (removidos.length === 0) { res.sendStatus(404); return; }
  res.json({ ok: true });
}));

/** Adquirir copia a definição para um bot novo da conta; o original do autor não muda. */
catalogoRouter.post("/:id/adquirir", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const [item] = await db.select({ item: catalogoItens, definicao: botVersoes.definicao })
    .from(catalogoItens).innerJoin(botVersoes, eq(catalogoItens.botVersaoId, botVersoes.id))
    .where(and(eq(catalogoItens.id, id), eq(catalogoItens.publicado, true))).limit(1);
  if (!item) { res.sendStatus(404); return; }
  if (item.item.autorContaId === contexto.conta.id) {
    erroJson(res, 409, "Este bot já pertence à sua conta."); return;
  }
  const [jaTem] = await db.select({ botId: aquisicoes.botGeradoId }).from(aquisicoes).where(and(
    eq(aquisicoes.contaId, contexto.conta.id), eq(aquisicoes.catalogoItemId, id))).limit(1);
  if (jaTem) { erroJson(res, 409, "Você já adquiriu este bot.", { botId: jaTem.botId }); return; }
  const validacao = validarDefinicao(item.definicao);
  if (!validacao.ok) { erroJson(res, 409, "O item publicado está inválido."); return; }
  await verificarLimiteDeBots(contexto.conta.id);
  const botId = randomUUID();
  const agora = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(bots).values({
      id: botId, contaId: contexto.conta.id, nome: validacao.definicao.nome,
      origemCatalogoId: id, ativo: true, criadoEm: agora,
    });
    await tx.insert(botVersoes).values({
      id: randomUUID(), botId, numero: 1, definicao: validacao.definicao,
      modoCriacao: "visual", criadoEm: agora,
    });
    await tx.insert(aquisicoes).values({
      id: randomUUID(), contaId: contexto.conta.id, catalogoItemId: id, botGeradoId: botId, adquiridoEm: agora,
    });
  });
  res.status(201).json({ botId, versao: 1 });
}));
