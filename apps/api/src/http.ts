import type { Request, Response } from "express";
import { ErroLimite } from "./limites.js";

export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function uuidDaRota(req: Request, nome = "id"): string | null {
  const valor = req.params[nome];
  return typeof valor === "string" && UUID.test(valor) ? valor : null;
}

export function erroJson(res: Response, status: number, mensagem: string, extra: object = {}) {
  res.status(status).json({ erros: [{ mensagem }], ...extra });
}

/** Envolve o handler: limites do plano viram 402; qualquer outra falha vira 500 sem vazar detalhes. */
export function rota(nome: string, handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    void handler(req, res).catch((erro) => {
      if (erro instanceof ErroLimite) {
        if (!res.headersSent) erroJson(res, 402, erro.message, { codigo: erro.codigo });
        return;
      }
      console.error(`Erro na rota de ${nome}:`, erro);
      if (!res.headersSent) erroJson(res, 500, "Erro interno.");
    });
  };
}
