import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { api, baixar } from "../lib/api";
import { toast } from "../store/toast";

type Metricas = {
  bot: { id: string; nome: string };
  conversas: { total: number; encerradas: number; ativas: number; publicas: number; taxaConclusao: number; duracaoMediaSegundos: number | null };
  mensagens: { total: number; porConversa: number };
  funil: { id: string; tipo: string; visitas: number; abandonos: number }[];
  porDia: { dia: string; total: number }[];
};

function duracao(s: number | null) {
  if (s === null) return "—";
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function MetricasPage() {
  const { id } = useParams();
  const [dados, setDados] = useState<Metricas | null>(null);
  useEffect(() => {
    api<Metricas>(`/api/bots/${id}/metricas`).then(setDados)
      .catch((e: Error) => toast.erro("Não foi possível carregar as métricas", e.message));
  }, [id]);

  if (!dados) return <div className="page"><div className="ev-empty">Carregando métricas…</div></div>;
  const maxVisitas = Math.max(1, ...dados.funil.map((f) => f.visitas));
  const maxDia = Math.max(1, ...dados.porDia.map((d) => d.total));

  return (
    <div className="page page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MÉTRICAS</div>
          <h1>{dados.bot.nome}<span className="heading-dot">.</span></h1>
          <p>Calculadas das conversas reais gravadas no banco, sem uso de IA.</p>
        </div>
        <div className="ev-actions" style={{ margin: 0 }}>
          <Link className="button button-ghost" to="/app">Voltar</Link>
          <button type="button" className="button button-primary"
            onClick={() => void baixar(`/api/bots/${dados.bot.id}/contatos.csv`, "contatos.csv").catch((e: Error) => toast.erro("Falha no download", e.message))}>
            <Icon name="download" size={14} /> Exportar contatos (CSV)
          </button>
        </div>
      </div>

      <div className="ev-kpis">
        <div className="ev-kpi"><small>Conversas</small><strong>{dados.conversas.total}</strong></div>
        <div className="ev-kpi"><small>Conclusão</small><strong>{dados.conversas.taxaConclusao}%</strong></div>
        <div className="ev-kpi"><small>Pelo link público</small><strong>{dados.conversas.publicas}</strong></div>
        <div className="ev-kpi"><small>Mensagens</small><strong>{dados.mensagens.total}</strong></div>
        <div className="ev-kpi"><small>Msgs por conversa</small><strong>{dados.mensagens.porConversa}</strong></div>
        <div className="ev-kpi"><small>Duração média</small><strong>{duracao(dados.conversas.duracaoMediaSegundos)}</strong></div>
      </div>

      <section className="surface-panel" style={{ marginTop: 18 }}>
        <h3>Onde as pessoas chegam e onde desistem</h3>
        <p className="ev-note">Cada barra é o número de conversas que passaram pela etapa. “Parou aqui” conta conversas que não terminaram nela.</p>
        {dados.conversas.total === 0 ? <div className="ev-empty">Ainda não há conversas. Compartilhe o link do bot para começar a medir.</div> : (
          <div className="ev-funnel">
            {dados.funil.map((f) => (
              <div className="ev-funnel-row" key={f.id}>
                <code title={f.id}>{f.id} · {f.tipo}</code>
                <div className="ev-bar"><i style={{ width: `${(f.visitas / maxVisitas) * 100}%` }} /></div>
                <span className="num">{f.visitas} {f.abandonos ? <span className="abandono">· parou aqui: {f.abandonos}</span> : null}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="surface-panel" style={{ marginTop: 18 }}>
        <h3>Conversas nos últimos 30 dias</h3>
        {dados.porDia.length === 0 ? <div className="ev-empty">Sem dados no período.</div> : (
          <div className="ev-spark" role="img" aria-label="Conversas por dia">
            {dados.porDia.map((d) => <i key={d.dia} title={`${d.dia}: ${d.total}`} style={{ height: `${(d.total / maxDia) * 100}%` }} />)}
          </div>
        )}
      </section>
    </div>
  );
}
