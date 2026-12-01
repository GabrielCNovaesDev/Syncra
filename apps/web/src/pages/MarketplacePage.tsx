import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { api, formatarData } from "../lib/api";
import { useBotsStore } from "../store/bots";
import { toast } from "../store/toast";

type Item = {
  id: string; titulo: string; descricao: string; categoria: string; precoCentavos: number;
  publicadoEm: string | null; versao: number; autor: string | null; aquisicoes: number;
};
type Previa = {
  etapas: number; por_tipo: Record<string, number>; variaveis: number; usa_ia: boolean;
  nos: { id: string; tipo: string }[];
};
type Minha = { publicados: { id: string }[]; adquiridos: { itemId: string; botId: string }[] };

const ROTULO_TIPO: Record<string, string> = {
  mensagem: "mensagens", pergunta: "perguntas", ia: "IA (opcional)", condicao: "condições", encerramento: "encerramentos",
};

export function MarketplacePage() {
  const navigate = useNavigate();
  const [itens, setItens] = useState<Item[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("");
  const [minha, setMinha] = useState<Minha>({ publicados: [], adquiridos: [] });
  const [carregando, setCarregando] = useState(true);
  const [detalhe, setDetalhe] = useState<(Item & { previa: Previa }) | null>(null);
  const [publicando, setPublicando] = useState(false);

  const carregar = useCallback(async () => {
    const consulta = new URLSearchParams();
    if (busca.trim()) consulta.set("q", busca.trim());
    if (categoria) consulta.set("categoria", categoria);
    try {
      const [lista, eu] = await Promise.all([
        api<{ itens: Item[]; categorias: string[] }>(`/api/catalogo?${consulta}`),
        api<Minha>("/api/catalogo/minha-conta"),
      ]);
      setItens(lista.itens); setCategorias(lista.categorias); setMinha(eu);
    } catch (e) { toast.erro("Não foi possível carregar o catálogo", (e as Error).message); }
    finally { setCarregando(false); }
  }, [busca, categoria]);

  useEffect(() => { const t = window.setTimeout(() => void carregar(), 250); return () => window.clearTimeout(t); }, [carregar]);

  async function abrir(item: Item) {
    try { setDetalhe({ ...item, ...(await api<Item & { previa: Previa }>(`/api/catalogo/${item.id}`)) }); }
    catch (e) { toast.erro("Não foi possível abrir o item", (e as Error).message); }
  }

  async function adquirir(item: Item) {
    try {
      const r = await api<{ botId: string }>(`/api/catalogo/${item.id}/adquirir`, { method: "POST" });
      toast.sucesso("Bot adicionado à sua conta", "Uma cópia editável foi criada no estúdio.");
      setDetalhe(null);
      navigate(`/app/studio?bot=${r.botId}`);
    } catch (e) { toast.erro("Não foi possível adquirir", (e as Error).message); }
  }

  const meu = (id: string) => minha.publicados.some((p) => p.id === id);
  const adquirido = (id: string) => minha.adquiridos.find((a) => a.itemId === id);

  return (
    <div className="page page-enter">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MARKETPLACE</div>
          <h1>Bots prontos para usar<span className="heading-dot">.</span></h1>
          <p>Adquira uma cópia editável ou publique um bot seu para outras contas.</p>
        </div>
        <button type="button" className="button button-primary" onClick={() => setPublicando(true)}>
          <Icon name="upload" size={15} /> Publicar um bot
        </button>
      </div>

      <div className="ev-toolbar">
        <input type="search" placeholder="Buscar pelo título…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar bots" />
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categorias.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>

      {carregando ? <div className="ev-empty">Carregando catálogo…</div>
        : itens.length === 0 ? <div className="ev-empty">Nenhum bot encontrado. Tente outra busca ou publique o seu.</div>
        : (
          <div className="ev-grid">
            {itens.map((item) => (
              <article className="ev-card" key={item.id}>
                <div className="ev-meta"><span>{item.categoria}</span><span>v{item.versao}</span><span>{item.aquisicoes} aquisições</span></div>
                <h3>{item.titulo}</h3>
                <p>{item.descricao}</p>
                <div className="ev-row">
                  <small className="ev-note">por {item.autor ?? "autor desconhecido"}</small>
                  <button type="button" className="button button-ghost ev-mini" onClick={() => void abrir(item)}>
                    {meu(item.id) ? "Meu bot" : adquirido(item.id) ? "Adquirido" : "Ver detalhes"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

      {detalhe ? (
        <Modal rotulo={detalhe.titulo} aoFechar={() => setDetalhe(null)}>
          <div className="ev-form" style={{ padding: 22, minWidth: "min(480px, 88vw)" }}>
            <div className="ev-meta"><span>{detalhe.categoria}</span><span>versão {detalhe.versao}</span><span>publicado em {formatarData(detalhe.publicadoEm)}</span></div>
            <h2 style={{ margin: 0 }}>{detalhe.titulo}</h2>
            <p className="ev-note" style={{ fontSize: 13 }}>{detalhe.descricao}</p>
            <div className="ev-code">
              {detalhe.previa.etapas} etapas · {detalhe.previa.variaveis} variáveis<br />
              {Object.entries(detalhe.previa.por_tipo).map(([t, n]) => `${n} ${ROTULO_TIPO[t] ?? t}`).join(" · ")}
            </div>
            {detalhe.previa.usa_ia ? <p className="ev-note">Este fluxo contém uma etapa de IA. Sem chave de IA configurada, ela responde um aviso e o fluxo continua.</p> : null}
            <p className="ev-note">A vitrine mostra só a estrutura. Ao adquirir, você recebe uma cópia completa e editável; o original do autor não é alterado.</p>
            <div className="ev-actions">
              <button type="button" className="button button-ghost" onClick={() => setDetalhe(null)}>Fechar</button>
              {meu(detalhe.id) ? null : adquirido(detalhe.id)
                ? <button type="button" className="button button-primary" onClick={() => navigate(`/app/studio?bot=${adquirido(detalhe.id)!.botId}`)}>Abrir meu bot</button>
                : <button type="button" className="button button-primary" onClick={() => void adquirir(detalhe)}>Adicionar à minha conta</button>}
            </div>
          </div>
        </Modal>
      ) : null}

      {publicando ? <PublicarModal categorias={categorias} aoFechar={() => setPublicando(false)} aoPublicar={() => { setPublicando(false); void carregar(); }} /> : null}
    </div>
  );
}

function PublicarModal({ categorias, aoFechar, aoPublicar }: { categorias: string[]; aoFechar: () => void; aoPublicar: () => void }) {
  const bots = useBotsStore((s) => s.lista);
  const carregarLista = useBotsStore((s) => s.carregarLista);
  const [botId, setBotId] = useState("");
  const [titulo, setTitulo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [categoria, setCategoria] = useState(categorias[0] ?? "Atendimento");
  const [enviando, setEnviando] = useState(false);
  useEffect(() => { void carregarLista().catch(() => undefined); }, [carregarLista]);
  useEffect(() => { if (!botId && bots[0]) { setBotId(bots[0].id); setTitulo(bots[0].nome); } }, [bots, botId]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    try {
      await api("/api/catalogo", { method: "POST", json: { botId, titulo, descricao, categoria } });
      toast.sucesso("Bot publicado no catálogo", "A versão mais recente já está na vitrine.");
      aoPublicar();
    } catch (err) { toast.erro("Não foi possível publicar", (err as Error).message); }
    finally { setEnviando(false); }
  }

  return (
    <Modal rotulo="Publicar bot" aoFechar={aoFechar}>
      <form className="ev-form" style={{ padding: 22, minWidth: "min(460px, 88vw)" }} onSubmit={(e) => void enviar(e)}>
        <h2 style={{ margin: 0 }}>Publicar no catálogo</h2>
        {bots.length === 0 ? <p className="ev-note">Você ainda não tem bots salvos. Crie e salve um fluxo no estúdio primeiro.</p> : (
          <>
            <label>Bot
              <select value={botId} onChange={(e) => { setBotId(e.target.value); setTitulo(bots.find((b) => b.id === e.target.value)?.nome ?? ""); }}>
                {bots.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
              </select>
            </label>
            <label>Título<input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={80} required /></label>
            <label>Descrição<textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={600} required placeholder="Para que serve e o que ele coleta." /></label>
            <label>Categoria
              <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
            </label>
            <p className="ev-note">Publica a versão mais recente do bot. Nesta fase os bots do catálogo são gratuitos.</p>
          </>
        )}
        <div className="ev-actions">
          <button type="button" className="button button-ghost" onClick={aoFechar}>Cancelar</button>
          <button type="submit" className="button button-primary" disabled={enviando || bots.length === 0}>{enviando ? "Publicando…" : "Publicar"}</button>
        </div>
      </form>
    </Modal>
  );
}
