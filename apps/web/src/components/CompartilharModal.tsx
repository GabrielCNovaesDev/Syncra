import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { api } from "../lib/api";
import { baseURL } from "../store/sessao";
import { toast } from "../store/toast";

type Link = { ativo: boolean; slug: string | null; versaoPublicada: number | null };

async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); toast.sucesso("Copiado"); }
  catch { toast.erro("Não foi possível copiar", "Selecione o texto e copie manualmente."); }
}

export function CompartilharModal({ botId, nome, aoFechar }: { botId: string; nome: string; aoFechar: () => void }) {
  const [link, setLink] = useState<Link | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    api<Link>(`/api/bots/${botId}/link-publico`).then(setLink)
      .catch((e: Error) => toast.erro("Não foi possível carregar o link", e.message));
  }, [botId]);

  async function definir(ativo: boolean) {
    setOcupado(true);
    try { setLink(await api<Link>(`/api/bots/${botId}/link-publico`, { method: "POST", json: { ativo } })); }
    catch (e) { toast.erro("Não foi possível atualizar o link", (e as Error).message); }
    finally { setOcupado(false); }
  }

  const url = link?.slug ? `${window.location.origin}/b/${link.slug}` : "";
  const api_ = baseURL.replace(/\/$/, "");
  const snippet = link?.slug ? `<script src="${api_}/widget.js" data-bot="${link.slug}" defer></script>` : "";

  return (
    <Modal rotulo="Compartilhar bot" aoFechar={aoFechar}>
      <div className="ev-form" style={{ padding: 22, minWidth: "min(520px, 90vw)" }}>
        <h2 style={{ margin: 0 }}>Compartilhar “{nome}”</h2>
        {!link ? <p className="ev-note">Carregando…</p> : (
          <>
            <p className="ev-note">
              {link.ativo
                ? `Link ativo, publicando a versão ${link.versaoPublicada}. Salvou uma versão nova? Use “Publicar versão mais recente”.`
                : "O link está desligado. Ao ligar, qualquer pessoa com o endereço poderá conversar com a versão mais recente do bot."}
            </p>
            {link.ativo && url ? (
              <>
                <label>Link para compartilhar
                  <div className="ev-row"><div className="ev-code" style={{ flex: 1 }}>{url}</div>
                    <button type="button" className="button button-ghost ev-mini" onClick={() => void copiar(url)}><Icon name="copy" size={13} /> Copiar</button></div>
                </label>
                <label>Widget para colar no seu site
                  <div className="ev-row"><div className="ev-code" style={{ flex: 1 }}>{snippet}</div>
                    <button type="button" className="button button-ghost ev-mini" onClick={() => void copiar(snippet)}><Icon name="copy" size={13} /> Copiar</button></div>
                </label>
                <p className="ev-note">Cada conversa consome a cota de mensagens do plano da sua conta. Visitantes aceitam o aviso de privacidade antes de conversar e podem baixar ou apagar a própria conversa.</p>
              </>
            ) : null}
            <div className="ev-actions">
              <button type="button" className="button button-ghost" onClick={aoFechar}>Fechar</button>
              {link.ativo ? <button type="button" className="button button-ghost" disabled={ocupado} onClick={() => void definir(false)}>Desligar link</button> : null}
              <button type="button" className="button button-primary" disabled={ocupado} onClick={() => void definir(true)}>
                {link.ativo ? "Publicar versão mais recente" : "Ligar link público"}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
