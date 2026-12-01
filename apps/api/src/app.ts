import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import { toNodeHandler } from "better-auth/node";
import { validarDefinicao } from "@syncra/shared";
import { assinaturaRouter, pagamentosRouter, planosRouter } from "./assinatura.js";
import { auth } from "./auth.js";
import { botsRouter } from "./bots.js";
import { catalogoRouter } from "./catalogo.js";
import { contextoDaConta } from "./contexto.js";
import { conversasRouter } from "./conversas.js";
import { lgpdRouter } from "./lgpd.js";
import { metricasBotRouter, metricasContaRouter } from "./metricas.js";
import { linkPublicoRouter, publicoRouter } from "./publico.js";
import { widgetRouter } from "./widget.js";

export function criarApp(): express.Express {
  const app = express();
  const origin = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";
  app.set("trust proxy", 1);

  // Rotas abertas ao site do cliente (widget): qualquer origem, sem cookies.
  app.use(widgetRouter);
  app.use("/api/publico", cors({ origin: true, credentials: false }), express.json({ limit: "16kb" }), publicoRouter);

  app.use(cors({ origin, credentials: true }));
  app.all("/api/auth/*", toNodeHandler(auth));
  app.use(express.json({
    limit: "1mb",
    // O webhook confere a assinatura sobre os bytes exatos recebidos.
    verify: (req, _res, buf) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf; },
  }));

  app.get("/health", (_req, res) => { res.json({ ok: true, servico: "syncra-api", etapa: "E7-E8" }); });

  app.post("/definicoes/validar", (req, res) => {
    const resultado = validarDefinicao(req.body);
    if (!resultado.ok) { res.status(400).json(resultado); return; }
    res.json(resultado);
  });

  app.get("/api/me", (req, res) => {
    void contextoDaConta(req).then((contexto) => {
      if (!contexto) { res.sendStatus(401); return; }
      res.json({
        usuario: { id: contexto.usuario.id, nome: contexto.usuario.nome, email: contexto.usuario.email },
        conta: { id: contexto.conta.id, nome: contexto.conta.nome },
      });
    }).catch((erro) => {
      console.error("Erro ao consultar a conta:", erro);
      res.status(500).json({ erro: "Erro interno." });
    });
  });

  app.use("/api/bots/:id", metricasBotRouter);
  app.use("/api/bots/:id/link-publico", linkPublicoRouter);
  app.use("/api/bots", botsRouter);
  app.use("/api/conversas", conversasRouter);
  app.use("/api/catalogo", catalogoRouter);
  app.use("/api/planos", planosRouter);
  app.use("/api/assinatura", assinaturaRouter);
  app.use("/api/pagamentos", pagamentosRouter);
  app.use("/api/metricas", metricasContaRouter);
  app.use("/api/lgpd", lgpdRouter);
  servirWeb(app);
  return app;
}

/** Em produção (SERVIR_WEB=1) a API também entrega o front: um só domínio, cookies first-party e WebSocket direto. */
function servirWeb(app: express.Express) {
  if (process.env.SERVIR_WEB !== "1") return;
  const pasta = process.env.WEB_DIST ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  if (!existsSync(path.join(pasta, "index.html"))) {
    console.warn(`SERVIR_WEB=1, mas o build do front não foi encontrado em ${pasta}.`);
    return;
  }
  app.use(express.static(pasta, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(pasta, "index.html")));
}
