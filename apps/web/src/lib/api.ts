import { baseURL } from "../store/sessao";

/** Chamada JSON à API; mostra a mensagem que o servidor enviou (limites do plano, validações). */
export async function api<T>(rota: string, init: (Omit<RequestInit, "body"> & { json?: unknown; token?: string; anonimo?: boolean }) = {}): Promise<T> {
  const { json, token, anonimo, ...resto } = init;
  const resposta = await fetch(`${baseURL}${rota}`, {
    ...resto,
    credentials: token || anonimo ? "omit" : "include",
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "x-visitante-token": token } : {}),
      ...resto.headers,
    },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  if (!resposta.ok) {
    const dados = await resposta.json().catch(() => null) as { erros?: { mensagem: string }[] } | null;
    if (dados?.erros?.[0]?.mensagem) throw new Error(dados.erros[0].mensagem);
    if (resposta.status === 401) throw new Error("Sua sessão expirou. Entre novamente.");
    if (resposta.status === 404) throw new Error("Não encontrado.");
    throw new Error("Não foi possível concluir a operação.");
  }
  return resposta.json() as Promise<T>;
}

export async function baixar(rota: string, nome: string) {
  const resposta = await fetch(`${baseURL}${rota}`, { credentials: "include" });
  if (!resposta.ok) throw new Error("Não foi possível gerar o arquivo.");
  const url = URL.createObjectURL(await resposta.blob());
  const a = document.createElement("a");
  a.href = url; a.download = nome; a.click();
  URL.revokeObjectURL(url);
}

export const formatarReais = (centavos: number) =>
  centavos === 0 ? "Grátis" : (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const formatarData = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }) : "—";
