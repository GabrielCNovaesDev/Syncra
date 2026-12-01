import { useCallback, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { api, formatarReais } from "../lib/api";
import { toast } from "../store/toast";

type Plano = { id: string; nome: string; precoCentavos: number; tetoMensagensMes: number | null; maxBots: number };
type Estado = {
  plano: Plano; assinaturaId: string | null; periodo: string;
  uso: { mensagens: number; teto: number | null }; bots: { usados: number; max: number };
};

function Barra({ valor, maximo }: { valor: number; maximo: number | null }) {
  const pct = maximo ? Math.min(100, Math.round((valor / maximo) * 100)) : 0;
  return <div className={`ev-bar ${pct >= 100 ? "perigo" : pct >= 80 ? "alerta" : ""}`}><i style={{ width: `${maximo ? pct : 8}%` }} /></div>;
}

export function AssinaturaPage() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [checkout, setCheckout] = useState<{ assinaturaId: string; plano: Plano } | null>(null);
  const [processando, setProcessando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [e, p] = await Promise.all([api<Estado>("/api/assinatura"), api<{ planos: Plano[] }>("/api/planos")]);
      setEstado(e); setPlanos(p.planos);
    } catch (err) { toast.erro("Não foi possível carregar a assinatura", (err as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function escolher(plano: Plano) {
    try {
      const r = await api<{ assinaturaId: string }>("/api/assinatura/checkout", { method: "POST", json: { planoId: plano.id } });
      setCheckout({ assinaturaId: r.assinaturaId, plano });
    } catch (err) { toast.erro("Não foi possível iniciar o checkout", (err as Error).message); }
  }

  async function pagar(resultado: "aprovado" | "recusado") {
    if (!checkout) return;
    setProcessando(true);
    try {
      await api(`/api/assinatura/${checkout.assinaturaId}/simular-pagamento`, { method: "POST", json: { resultado } });
      if (resultado === "aprovado") toast.sucesso(`Plano ${checkout.plano.nome} ativado`, "Os novos limites já valem.");
      else toast.info("Pagamento recusado", "Nada foi cobrado e o plano não mudou.");
      setCheckout(null); await carregar();
    } catch (err) { toast.erro("Falha no pagamento", (err as Error).message); }
    finally { setProcessando(false); }
  }

  async function cancelar() {
    try { await api("/api/assinatura/cancelar", { method: "POST" }); toast.info("Assinatura cancelada", "A conta voltou ao plano gratuito."); await carregar(); }
    catch (err) { toast.erro("Não foi possível cancelar", (err as Error).message); }
  }

  return (
    <div className="page page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ASSINATURA</div>
          <h1>Plano e consumo<span className="heading-dot">.</span></h1>
          <p>O teto de mensagens é conferido antes de cada resposta do bot.</p>
        </div>
        {estado?.assinaturaId ? <button type="button" className="button button-ghost" onClick={() => void cancelar()}>Cancelar assinatura</button> : null}
      </div>

      {estado ? (
        <section className="surface-panel" style={{ marginTop: 18 }}>
          <div className="ev-row"><h3 style={{ margin: 0 }}>Plano atual: {estado.plano.nome}</h3><span className="outline-tag">{formatarReais(estado.plano.precoCentavos)}{estado.plano.precoCentavos ? "/mês" : ""}</span></div>
          <div className="ev-usage">
            <div className="ev-usage-row">
              <div><span>Mensagens em {estado.periodo.slice(0, 7)}</span><strong>{estado.uso.mensagens}{estado.uso.teto ? ` / ${estado.uso.teto}` : " · sem teto"}</strong></div>
              <Barra valor={estado.uso.mensagens} maximo={estado.uso.teto} />
            </div>
            <div className="ev-usage-row">
              <div><span>Bots na conta</span><strong>{estado.bots.usados} / {estado.bots.max}</strong></div>
              <Barra valor={estado.bots.usados} maximo={estado.bots.max} />
            </div>
          </div>
        </section>
      ) : null}

      <div className="ev-plans">
        {planos.map((plano) => {
          const atual = estado?.plano.id === plano.id;
          return (
            <article key={plano.id} className={`ev-plan ${atual ? "atual" : ""}`}>
              <strong>{plano.nome}</strong>
              <div className="preco">{formatarReais(plano.precoCentavos)}{plano.precoCentavos ? <small> /mês</small> : null}</div>
              <ul>
                <li>{plano.tetoMensagensMes ? `${plano.tetoMensagensMes.toLocaleString("pt-BR")} mensagens por mês` : "Mensagens sem teto"}</li>
                <li>Até {plano.maxBots} bots</li>
                <li>Link público e widget</li>
              </ul>
              <button type="button" className={atual ? "button button-ghost" : "button button-primary"} disabled={atual} onClick={() => void escolher(plano)}>
                {atual ? "Plano atual" : "Escolher plano"}
              </button>
            </article>
          );
        })}
      </div>
      <p className="ev-note" style={{ marginTop: 14 }}>Pagamento em modo sandbox: nenhum valor real é cobrado. O fluxo usa o mesmo webhook assinado e idempotente que o Mercado Pago usará em produção.</p>

      {checkout ? (
        <Modal rotulo="Checkout sandbox" aoFechar={processando ? undefined : () => setCheckout(null)}>
          <div className="ev-form" style={{ padding: 22, minWidth: "min(420px, 88vw)" }}>
            <h2 style={{ margin: 0 }}>Checkout · {checkout.plano.nome}</h2>
            <div className="ev-code">Total: {formatarReais(checkout.plano.precoCentavos)}/mês<br />Ambiente: sandbox (sem cobrança real)</div>
            <p className="ev-note">Escolha o resultado que o gateway deve simular. Ele chega ao servidor como um evento assinado.</p>
            <div className="ev-actions">
              <button type="button" className="button button-ghost" disabled={processando} onClick={() => void pagar("recusado")}>Simular recusa</button>
              <button type="button" className="button button-primary" disabled={processando} onClick={() => void pagar("aprovado")}><Icon name="check" size={14} /> Simular pagamento aprovado</button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
