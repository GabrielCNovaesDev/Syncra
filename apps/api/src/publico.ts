import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { validarDefinicao } from "@syncra/shared";
import { contextoDaConta } from "./contexto.js";
import { db } from "./db/client.js";
import { bots, botVersoes, conversas, mensagens } from "./db/schema.js";
import { erroJson, rota as rotaBase, uuidDaRota } from "./http.js";
import { ErroLimite } from "./limites.js";
import { avancarConversa, type Emissor } from "./motor-conversa.js";

export const publicoRouter: Router = Router();
export const linkPublicoRouter: Router = Router({ mergeParams: true });
const rota = (fn: (req: Request, res: Response) => Promise<void>) => rotaBase("publico", fn);

const ALFABETO = "abcdefghjkmnpqrstuvwxyz23456789";
export function novoSlug(tamanho = 10): string {
  return Array.from({ length: tamanho }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");
}
export const hashDoToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function tokenConfere(token: unknown, hashGuardado: string | null): boolean {
  if (typeof token !== "string" || !hashGuardado || token.length > 200) return false;
  const a = Buffer.from(hashDoToken(token));
  const b = Buffer.from(hashGuardado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Limitador simples por IP + rota. Suficiente para o piloto; em produção iria para o Redis. */
export function criarLimitador(maximo: number, janelaMs: number) {
  const acessos = new Map<string, number[]>();
  return (chave: string, agora = Date.now()): boolean => {
    const recentes = (acessos.get(chave) ?? []).filter((t) => agora - t < janelaMs);
    if (recentes.length >= maximo) { acessos.set(chave, recentes); return false; }
    recentes.push(agora);
    acessos.set(chave, recentes);
    if (acessos.size > 5000) for (const [k, v] of acessos) if (!v.some((t) => agora - t < janelaMs)) acessos.delete(k);
    return true;
  };
}
const limite = criarLimitador(60, 60_000);
function limitar(req: Request, res: Response): boolean {
  if (limite(`${req.ip}:${req.path.split("/")[1] ?? ""}`)) return true;
  erroJson(res, 429, "Muitas requisições. Aguarde um instante.");
  return false;
}

// ── Dono do bot: liga/desliga o link público ────────────────────────────────

linkPublicoRouter.get("/", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const [bot] = await db.select().from(bots).where(and(
    eq(bots.id, id), eq(bots.contaId, contexto.conta.id), isNull(bots.excluidoEm))).limit(1);
  if (!bot) { res.sendStatus(404); return; }
  let versao: number | null = null;
  if (bot.versaoPublicadaId) {
    const [v] = await db.select({ numero: botVersoes.numero }).from(botVersoes)
      .where(eq(botVersoes.id, bot.versaoPublicadaId)).limit(1);
    versao = v?.numero ?? null;
  }
  res.json({ ativo: bot.linkPublicoAtivo, slug: bot.slugPublico, versaoPublicada: versao });
}));

/** Ativar sempre publica a versão mais recente; conversas antigas seguem presas à versão em que começaram. */
linkPublicoRouter.post("/", rota(async (req, res) => {
  const contexto = await contextoDaConta(req);
  if (!contexto) { res.sendStatus(401); return; }
  const id = uuidDaRota(req);
  if (!id) { res.sendStatus(404); return; }
  const ativo = req.body?.ativo !== false;
  const resultado = await db.transaction(async (tx) => {
    const [bot] = await tx.select().from(bots).where(and(
      eq(bots.id, id), eq(bots.contaId, contexto.conta.id), isNull(bots.excluidoEm))).for("update").limit(1);
    if (!bot) return null;
    if (!ativo) {
      await tx.update(bots).set({ linkPublicoAtivo: false }).where(eq(bots.id, id));
      return { ativo: false, slug: bot.slugPublico, versaoPublicada: null as number | null };
    }
    const [versao] = await tx.select().from(botVersoes).where(eq(botVersoes.botId, id))
      .orderBy(desc(botVersoes.numero)).limit(1);
    if (!versao) return null;
    const validacao = validarDefinicao(versao.definicao);
    if (!validacao.ok) return "invalida" as const;
    const slug = bot.slugPublico ?? novoSlug();
    await tx.update(bots).set({ linkPublicoAtivo: true, slugPublico: slug, versaoPublicadaId: versao.id })
      .where(eq(bots.id, id));
    return { ativo: true, slug, versaoPublicada: versao.numero };
  });
  if (resultado === null) { res.sendStatus(404); return; }
  if (resultado === "invalida") { erroJson(res, 400, "Corrija os erros do fluxo antes de publicar o link."); return; }
  res.json(resultado);
}));

// ── Visitante anônimo ───────────────────────────────────────────────────────

async function botPublico(slug: string) {
  if (!/^[a-z0-9]{6,20}$/.test(slug)) return null;
  const [bot] = await db.select().from(bots).where(and(
    eq(bots.slugPublico, slug), eq(bots.linkPublicoAtivo, true), eq(bots.ativo, true), isNull(bots.excluidoEm))).limit(1);
  return bot ?? null;
}

function coletor() {
  const novas: { id: string; papel: string; conteudo: string; noId: string | null }[] = [];
  let estado = "ativa";
  const emissor: Emissor = {
    emit: (evento, dados) => {
      if (evento === "conversa:mensagem") {
        const m = dados as { id: string; papel: string; conteudo: string; noId?: string | null };
        if (m.papel !== "usuario") novas.push({ id: m.id, papel: m.papel, conteudo: m.conteudo, noId: m.noId ?? null });
      } else if (evento === "conversa:estado") estado = (dados as { estado: string }).estado;
    },
  };
  return { emissor, resultado: () => ({ mensagens: novas, estado }) };
}

const emAndamento = new Set<string>();

async function executarTurno(conversaId: string, contaId: string, texto: string | undefined, res: Response) {
  if (emAndamento.has(conversaId)) { erroJson(res, 409, "Aguarde a resposta anterior."); return; }
  emAndamento.add(conversaId);
  try {
    const c = coletor();
    await avancarConversa(conversaId, contaId, texto, c.emissor);
    const { mensagens: novas, estado } = c.resultado();
    res.json({ mensagens: novas, estado });
  } catch (erro) {
    if (erro instanceof ErroLimite) {
      erroJson(res, 429, "Este atendimento está indisponível no momento. Tente novamente mais tarde.");
    } else {
      console.error("Erro no turno público:", erro);
      erroJson(res, 500, "Não foi possível processar a mensagem.");
    }
  } finally { emAndamento.delete(conversaId); }
}

publicoRouter.get("/:slug", rota(async (req, res) => {
  if (!limitar(req, res)) return;
  const bot = await botPublico(String(req.params.slug));
  if (!bot) { res.sendStatus(404); return; }
  res.json({ nome: bot.nome, slug: bot.slugPublico });
}));

publicoRouter.post("/:slug/conversas", rota(async (req, res) => {
  if (!limitar(req, res)) return;
  const bot = await botPublico(String(req.params.slug));
  if (!bot || !bot.versaoPublicadaId) { res.sendStatus(404); return; }
  if (req.body?.consentimento !== true) {
    erroJson(res, 400, "É preciso aceitar o aviso de privacidade para conversar."); return;
  }
  const [versao] = await db.select().from(botVersoes).where(eq(botVersoes.id, bot.versaoPublicadaId)).limit(1);
  const validacao = versao ? validarDefinicao(versao.definicao) : null;
  if (!versao || !validacao?.ok) { erroJson(res, 409, "Este bot está indisponível."); return; }
  const token = randomBytes(24).toString("hex");
  const id = randomUUID();
  const agora = new Date();
  await db.insert(conversas).values({
    id, botId: bot.id, botVersaoId: versao.id, canal: "web", origem: "publico",
    identificadorExterno: hashDoToken(token), estado: "ativa", noAtual: validacao.definicao.no_inicial,
    variaveis: {}, consentimentoEm: agora, iniciadaEm: agora,
    expurgoEm: new Date(agora.getTime() + 90 * 24 * 60 * 60 * 1000),
  });
  const c = coletor();
  try {
    await avancarConversa(id, bot.contaId, undefined, c.emissor);
  } catch (erro) {
    await db.delete(conversas).where(eq(conversas.id, id));
    if (erro instanceof ErroLimite) { erroJson(res, 429, "Este atendimento está indisponível no momento."); return; }
    throw erro;
  }
  res.status(201).json({ conversaId: id, token, ...c.resultado() });
}));

async function conversaDoVisitante(req: Request, res: Response) {
  const id = uuidDaRota(req, "conversaId");
  const token = req.header("x-visitante-token");
  if (!id) { res.sendStatus(404); return null; }
  const [linha] = await db.select({ conversa: conversas, contaId: bots.contaId })
    .from(conversas).innerJoin(bots, eq(conversas.botId, bots.id))
    .where(and(eq(conversas.id, id), eq(conversas.origem, "publico"))).limit(1);
  if (!linha || !tokenConfere(token, linha.conversa.identificadorExterno)) { res.sendStatus(404); return null; }
  return linha;
}

publicoRouter.post("/conversas/:conversaId/mensagens", rota(async (req, res) => {
  if (!limitar(req, res)) return;
  const linha = await conversaDoVisitante(req, res);
  if (!linha) return;
  const texto = req.body?.texto;
  if (typeof texto !== "string" || !texto.trim() || texto.length > 1000) {
    erroJson(res, 400, "Digite uma mensagem de até 1000 caracteres."); return;
  }
  await executarTurno(linha.conversa.id, linha.contaId, texto, res);
}));

/** Direito de acesso do titular (LGPD art. 18): o visitante baixa o que ficou guardado. */
publicoRouter.get("/conversas/:conversaId/dados", rota(async (req, res) => {
  if (!limitar(req, res)) return;
  const linha = await conversaDoVisitante(req, res);
  if (!linha) return;
  const historico = await db.select({
    papel: mensagens.papel, conteudo: mensagens.conteudo, criadaEm: mensagens.criadaEm,
  }).from(mensagens).where(eq(mensagens.conversaId, linha.conversa.id)).orderBy(mensagens.criadaEm);
  res.json({
    conversa: {
      id: linha.conversa.id, estado: linha.conversa.estado, iniciadaEm: linha.conversa.iniciadaEm,
      consentimentoEm: linha.conversa.consentimentoEm, expurgoEm: linha.conversa.expurgoEm,
      variaveis: linha.conversa.variaveis,
    },
    mensagens: historico,
  });
}));

/** Direito de eliminação: apaga mensagens e a conversa. */
publicoRouter.delete("/conversas/:conversaId", rota(async (req, res) => {
  if (!limitar(req, res)) return;
  const linha = await conversaDoVisitante(req, res);
  if (!linha) return;
  await db.transaction(async (tx) => {
    await tx.delete(mensagens).where(eq(mensagens.conversaId, linha.conversa.id));
    await tx.delete(conversas).where(eq(conversas.id, linha.conversa.id));
  });
  res.json({ ok: true });
}));

