import { useCallback, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { api, baixar, formatarData } from "../lib/api";
import { toast } from "../store/toast";

type Resumo = { retencaoDias: number; conversas: number; comConsentimento: number; vencidas: number; proximoExpurgo: string | null };

export function PrivacidadePage() {
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const carregar = useCallback(() => api<Resumo>("/api/lgpd/resumo").then(setResumo)
    .catch((e: Error) => toast.erro("Não foi possível carregar", e.message)), []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function expurgar() {
    try {
      const r = await api<{ conversas: number; mensagens: number }>("/api/lgpd/expurgar", { method: "POST" });
      toast.sucesso("Expurgo concluído", `${r.conversas} conversas e ${r.mensagens} mensagens removidas.`);
      await carregar();
    } catch (e) { toast.erro("Falha no expurgo", (e as Error).message); }
  }

  return (
    <div className="page page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PRIVACIDADE · LGPD</div>
          <h1>Dados e retenção<span className="heading-dot">.</span></h1>
          <p>Conversas ficam por {resumo?.retencaoDias ?? 90} dias e depois são apagadas automaticamente, a cada hora.</p>
        </div>
        <button type="button" className="button button-primary" onClick={() => void baixar("/api/lgpd/exportar", "syncra-meus-dados.json").catch((e: Error) => toast.erro("Falha no download", e.message))}>
          <Icon name="download" size={14} /> Exportar todos os meus dados
        </button>
      </div>

      <div className="ev-kpis">
        <div className="ev-kpi"><small>Conversas guardadas</small><strong>{resumo?.conversas ?? "—"}</strong></div>
        <div className="ev-kpi"><small>Com consentimento</small><strong>{resumo?.comConsentimento ?? "—"}</strong></div>
        <div className="ev-kpi"><small>Vencidas</small><strong>{resumo?.vencidas ?? "—"}</strong></div>
        <div className="ev-kpi"><small>Próximo expurgo</small><strong style={{ fontSize: 16 }}>{formatarData(resumo?.proximoExpurgo)}</strong></div>
      </div>

      <section className="surface-panel" style={{ marginTop: 18 }}>
        <h3>O que o Syncra faz com os dados</h3>
        <p className="ev-note">
          Visitantes do link público aceitam o aviso de privacidade antes de conversar; o aceite fica registrado na conversa.
          Cada visitante pode baixar (direito de acesso) ou apagar (direito de eliminação) a própria conversa pela tela do chat.
          Como responsável pelo bot, você pode exportar tudo o que a conta guarda e remover conversas vencidas agora.
        </p>
        <div className="ev-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="button button-ghost" onClick={() => void expurgar()} disabled={!resumo?.vencidas}>
            <Icon name="trash" size={14} /> Apagar conversas vencidas agora
          </button>
        </div>
      </section>
    </div>
  );
}
