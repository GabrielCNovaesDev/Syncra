import "dotenv/config";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { validarDefinicao, type ConexaoBot, type DefinicaoBot, type NoBot, type VariavelBot } from "@syncra/shared";
import { db } from "./client.js";
import { botVersoes, bots, catalogoItens, contas, planos } from "./schema.js";

export const STARTER_ID = "11111111-1111-4111-8111-111111111111";
const PILOTO_ID = "11111111-1111-4111-8111-222222222222";
const CRIADOR_ID = "11111111-1111-4111-8111-333333333333";
const NEGOCIOS_ID = "11111111-1111-4111-8111-444444444444";
const CONTA_OFICIAL_ID = "22222222-2222-4222-8222-000000000001";

const PLANOS = [
  { id: STARTER_ID, nome: "Starter", precoCentavos: 0, tetoMensagensMes: 1000, maxBots: 5, ativo: true },
  { id: CRIADOR_ID, nome: "Criador", precoCentavos: 2900, tetoMensagensMes: 10000, maxBots: 15, ativo: true },
  { id: NEGOCIOS_ID, nome: "Negócios", precoCentavos: 9900, tetoMensagensMes: 100000, maxBots: 50, ativo: true },
  // Plano interno de piloto: não aparece na vitrine de planos.
  { id: PILOTO_ID, nome: "Ilimitado (piloto)", precoCentavos: 0, tetoMensagensMes: null, maxBots: 20, ativo: false },
];

type NoSemId = NoBot extends infer T ? (T extends { id: string } ? Omit<T, "id"> : never) : never;

function montar(nome: string, instrucao: string, variaveis: VariavelBot[], nos: Record<string, NoSemId>,
  conexoes: [string, string, string?][]): DefinicaoBot {
  const lista = Object.entries(nos).map(([id, no]) => ({ id, ...no }) as NoBot);
  const posicoes = Object.fromEntries(lista.map((no, i) => [no.id, { x: (i % 3) * 280, y: Math.floor(i / 3) * 170 }]));
  const definicao: DefinicaoBot = {
    versao_schema: 1, nome, modelo_padrao: "modelo-rapido", instrucao_global: instrucao,
    no_inicial: lista[0]!.id, variaveis, nos: lista,
    conexoes: conexoes.map(([de, para, condicao]): ConexaoBot => ({ de, para, condicao: condicao ?? null })),
    metadados_editor: { posicoes },
  };
  const resultado = validarDefinicao(definicao);
  if (!resultado.ok) throw new Error(`Seed inválido (${nome}): ${resultado.erros[0]?.mensagem}`);
  return resultado.definicao;
}
const texto = (chave: string, obrigatoria = false): VariavelBot => ({ chave, tipo: "texto", obrigatoria });

const CATALOGO = [
  {
    id: "33333333-3333-4333-8333-000000000001", titulo: "Atendimento para pequenos negócios",
    descricao: "Recebe o cliente, entende o assunto e registra nome e contato para retorno da equipe.",
    categoria: "Atendimento",
    definicao: montar("Atendimento para pequenos negócios", "Atendimento cordial e objetivo.",
      [texto("nome_cliente", true), texto("assunto", true), texto("contato")],
      {
        boas_vindas: { tipo: "mensagem", texto: "Olá! Eu ajudo a registrar o seu pedido de atendimento." },
        pergunta_nome: { tipo: "pergunta", texto: "Qual é o seu nome?", variavel_destino: "nome_cliente" },
        pergunta_assunto: { tipo: "pergunta", texto: "Prazer, {{nome_cliente}}! Sobre o que você quer falar?", variavel_destino: "assunto" },
        pergunta_contato: { tipo: "pergunta", texto: "Qual telefone ou e-mail devemos usar para o retorno?", variavel_destino: "contato" },
        tem_contato: { tipo: "condicao", expressao: "contato" },
        registrado: { tipo: "mensagem", texto: "Pedido registrado: {{assunto}}. Entraremos em contato por {{contato}}." },
        fim: { tipo: "encerramento", texto_final: "Obrigado, {{nome_cliente}}! Até logo." },
        fim_sem_contato: { tipo: "encerramento", texto_final: "Sem contato não conseguimos retornar. Volte quando quiser!" },
      },
      [["boas_vindas", "pergunta_nome"], ["pergunta_nome", "pergunta_assunto"], ["pergunta_assunto", "pergunta_contato"],
        ["pergunta_contato", "tem_contato"], ["tem_contato", "registrado", "truthy"], ["tem_contato", "fim_sem_contato", "else"],
        ["registrado", "fim"]]),
  },
  {
    id: "33333333-3333-4333-8333-000000000002", titulo: "Acolhimento e encaminhamento de bem-estar",
    descricao: "Faz uma conversa de acolhimento, pergunta se a pessoa deseja contato da equipe e indica canais de apoio.",
    categoria: "Saúde",
    definicao: montar("Acolhimento e encaminhamento de bem-estar", "Tom acolhedor. Não faz diagnóstico.",
      [texto("nome", true), texto("como_esta"), texto("quer_contato")],
      {
        boas_vindas: { tipo: "mensagem", texto: "Olá! Este é um espaço de acolhimento. Não substitui atendimento profissional." },
        pergunta_nome: { tipo: "pergunta", texto: "Como posso te chamar?", variavel_destino: "nome" },
        pergunta_como_esta: { tipo: "pergunta", texto: "{{nome}}, como você tem se sentido nos últimos dias?", variavel_destino: "como_esta" },
        pergunta_contato: { tipo: "pergunta", texto: "Quer que alguém da equipe entre em contato? Responda com o melhor contato, ou deixe em branco para pular.", variavel_destino: "quer_contato" },
        quer: { tipo: "condicao", expressao: "quer_contato" },
        encaminhado: { tipo: "mensagem", texto: "Obrigado por confiar em nós. A equipe falará com você em {{quer_contato}}." },
        orientacao: { tipo: "mensagem", texto: "Se precisar conversar agora, o CVV atende 24 horas pelo telefone 188." },
        fim: { tipo: "encerramento", texto_final: "Cuide-se, {{nome}}." },
      },
      [["boas_vindas", "pergunta_nome"], ["pergunta_nome", "pergunta_como_esta"], ["pergunta_como_esta", "pergunta_contato"],
        ["pergunta_contato", "quer"], ["quer", "encaminhado", "truthy"], ["quer", "orientacao", "else"],
        ["encaminhado", "orientacao"], ["orientacao", "fim"]]),
  },
  {
    id: "33333333-3333-4333-8333-000000000003", titulo: "Inscrição em evento ou oficina",
    descricao: "Coleta nome, e-mail e turno de participação e confirma a inscrição.",
    categoria: "Eventos",
    definicao: montar("Inscrição em evento ou oficina", "Objetivo e simpático.",
      [texto("nome", true), texto("email", true), texto("turno")],
      {
        boas_vindas: { tipo: "mensagem", texto: "Bem-vindo(a)! Vamos fazer a sua inscrição." },
        pergunta_nome: { tipo: "pergunta", texto: "Qual é o seu nome completo?", variavel_destino: "nome" },
        pergunta_email: { tipo: "pergunta", texto: "Qual é o seu e-mail?", variavel_destino: "email" },
        pergunta_turno: { tipo: "pergunta", texto: "Prefere participar de manhã ou à tarde?", variavel_destino: "turno" },
        confirmacao: { tipo: "mensagem", texto: "Inscrição de {{nome}} ({{email}}) registrada para o turno: {{turno}}." },
        fim: { tipo: "encerramento", texto_final: "Enviaremos os detalhes por e-mail. Até lá!" },
      },
      [["boas_vindas", "pergunta_nome"], ["pergunta_nome", "pergunta_email"], ["pergunta_email", "pergunta_turno"],
        ["pergunta_turno", "confirmacao"], ["confirmacao", "fim"]]),
  },
];

async function seed() {
  for (const plano of PLANOS) {
    await db.insert(planos).values(plano).onConflictDoUpdate({ target: planos.id, set: plano });
  }
  // Bancos criados pela versão antiga do seed têm o plano de piloto com outro id: some da vitrine também.
  await db.update(planos).set({ ativo: false }).where(eq(planos.nome, "Ilimitado (piloto)"));
  await db.insert(contas).values({ id: CONTA_OFICIAL_ID, nome: "Syncra Labs", criadoEm: new Date() }).onConflictDoNothing();

  for (const item of CATALOGO) {
    const [existente] = await db.select().from(catalogoItens).where(eq(catalogoItens.id, item.id)).limit(1);
    if (existente) continue;
    const botId = randomUUID();
    const versaoId = randomUUID();
    const agora = new Date();
    await db.transaction(async (tx) => {
      await tx.insert(bots).values({ id: botId, contaId: CONTA_OFICIAL_ID, nome: item.titulo, ativo: true, criadoEm: agora });
      await tx.insert(botVersoes).values({
        id: versaoId, botId, numero: 1, definicao: item.definicao, modoCriacao: "visual", publicadaEm: agora, criadoEm: agora,
      });
      await tx.insert(catalogoItens).values({
        id: item.id, botVersaoId: versaoId, titulo: item.titulo, descricao: item.descricao,
        categoria: item.categoria, precoCentavos: 0, publicado: true, publicadoEm: agora, autorContaId: CONTA_OFICIAL_ID,
      });
    });
  }
  console.log("Seed aplicado: planos e catálogo oficial.");
}

await seed();
process.exit(0);
