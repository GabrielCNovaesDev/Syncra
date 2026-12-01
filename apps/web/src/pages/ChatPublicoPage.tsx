import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";

type Msg = { id: string; papel: string; conteudo: string };
type Sessao = { conversaId: string; token: string };

const chave = (slug: string) => `syncra.publico.${slug}`;
function lerSessao(slug: string): Sessao | null {
  try { return JSON.parse(sessionStorage.getItem(chave(slug)) ?? "null") as Sessao | null; } catch { return null; }
}
function gravarSessao(slug: string, s: Sessao | null) {
  try { if (s) sessionStorage.setItem(chave(slug), JSON.stringify(s)); else sessionStorage.removeItem(chave(slug)); } catch { /* armazenamento bloqueado */ }
}

export function ChatPublicoPage() {
  const { slug = "" } = useParams();
  const [params] = useSearchParams();
  const embutido = params.get("embed") === "1";
  const [nome, setNome] = useState<string | null>(null);
  const [indisponivel, setIndisponivel] = useState(false);
  const [sessao, setSessao] = useState<Sessao | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [estado, setEstado] = useState("ativa");
  const [aceite, setAceite] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState("");
  const fim = useRef<HTMLDivElement>(null);

  const restaurar = useCallback(async (s: Sessao) => {
    try {
      const d = await api<{ conversa: { estado: string }; mensagens: { papel: string; conteudo: string; criadaEm: string }[] }>(
        `/api/publico/conversas/${s.conversaId}/dados`, { token: s.token });
      setMsgs(d.mensagens.map((m, i) => ({ id: `h${i}`, papel: m.papel, conteudo: m.conteudo })));
      setEstado(d.conversa.estado); setSessao(s);
    } catch { gravarSessao(slug, null); }
  }, [slug]);

  useEffect(() => {
    api<{ nome: string }>(`/api/publico/${slug}`, { anonimo: true }).then((b) => setNome(b.nome)).catch(() => setIndisponivel(true));
    const guardada = lerSessao(slug);
    if (guardada) void restaurar(guardada);
  }, [slug, restaurar]);

  useEffect(() => { fim.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  async function iniciar() {
    setEnviando(true); setAviso("");
    try {
      const r = await api<{ conversaId: string; token: string; mensagens: Msg[]; estado: string }>(
        `/api/publico/${slug}/conversas`, { method: "POST", json: { consentimento: true }, anonimo: true });
      const s = { conversaId: r.conversaId, token: r.token };
      gravarSessao(slug, s); setSessao(s); setMsgs(r.mensagens); setEstado(r.estado);
    } catch (e) { setAviso((e as Error).message); } finally { setEnviando(false); }
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!sessao || !texto.trim() || enviando) return;
    const minha = texto.trim();
    setTexto(""); setEnviando(true); setAviso("");
    setMsgs((m) => [...m, { id: `u${Date.now()}`, papel: "usuario", conteudo: minha }]);
    try {
      const r = await api<{ mensagens: Msg[]; estado: string }>(
        `/api/publico/conversas/${sessao.conversaId}/mensagens`, { method: "POST", json: { texto: minha }, token: sessao.token });
      setMsgs((m) => [...m, ...r.mensagens]); setEstado(r.estado);
    } catch (err) { setAviso((err as Error).message); } finally { setEnviando(false); }
  }

  async function baixarMeusDados() {
    if (!sessao) return;
    const d = await api<unknown>(`/api/publico/conversas/${sessao.conversaId}/dados`, { token: sessao.token }).catch(() => null);
    if (!d) { setAviso("Não foi possível baixar os dados."); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "minha-conversa.json"; a.click(); URL.revokeObjectURL(url);
  }

  async function apagar() {
    if (!sessao) return;
    try {
      await api(`/api/publico/conversas/${sessao.conversaId}`, { method: "DELETE", token: sessao.token });
      gravarSessao(slug, null); setSessao(null); setMsgs([]); setEstado("ativa"); setAceite(false);
      setAviso("Sua conversa foi apagada.");
    } catch (err) { setAviso((err as Error).message); }
  }

  if (indisponivel) return <div className="pub"><div className="pub-consent"><h1>Atendimento indisponível</h1><p>Este link não está ativo no momento.</p></div></div>;

  return (
    <div className="pub">
      {embutido ? null : <div className="pub-head">{nome ?? "Carregando…"}</div>}
      {!sessao ? (
        <div className="pub-consent">
          <h1>{nome ?? "Atendimento"}</h1>
          <p>Para conversar, guardamos as mensagens e as respostas que você der por até 90 dias, para melhorar o atendimento. Você pode baixar ou apagar a conversa a qualquer momento.</p>
          <label style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "flex-start" }}>
            <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
            Li e aceito o aviso de privacidade.
          </label>
          <button type="button" className="button button-primary" disabled={!aceite || enviando || !nome} onClick={() => void iniciar()}>
            {enviando ? "Iniciando…" : "Iniciar conversa"}
          </button>
          {aviso ? <p role="alert" style={{ color: "#f0a35e" }}>{aviso}</p> : null}
        </div>
      ) : (
        <>
          <div className="pub-body" aria-live="polite">
            {msgs.map((m) => <div key={m.id} className={`pub-msg ${m.papel === "usuario" ? "eu" : "bot"}`}>{m.conteudo}</div>)}
            {aviso ? <div role="alert" className="pub-msg bot" style={{ color: "#f0a35e" }}>{aviso}</div> : null}
            <div ref={fim} />
          </div>
          {estado === "encerrada" ? <div className="pub-privacy">Conversa encerrada.</div> : (
            <form className="pub-foot" onSubmit={(e) => void enviar(e)}>
              <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Digite sua mensagem" maxLength={1000} aria-label="Mensagem" disabled={enviando} />
              <button type="submit" className="button button-primary" disabled={enviando || !texto.trim()}>Enviar</button>
            </form>
          )}
          <div className="pub-privacy">
            <button type="button" onClick={() => void baixarMeusDados()}>Baixar meus dados</button>
            <button type="button" onClick={() => void apagar()}>Apagar minha conversa</button>
          </div>
        </>
      )}
    </div>
  );
}
