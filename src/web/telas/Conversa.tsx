import { useChat } from "@ai-sdk/react";
import { Menu } from "@base-ui/react/menu";
import { lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { apiImagensDoPedido, pararResposta, useApi } from "../api";
import { Avatar } from "../componentes/Avatar";
import { BotaoMenu } from "../componentes/BotaoMenu";
import { antesDeAprovar, aprovacoesPendentes, CartaoAprovacao } from "../componentes/CartaoAprovacao";
import { CartaoTarefa, tarefaIdDa } from "../componentes/CartaoTarefa";
import { Composer } from "../componentes/Composer";
import { Pensando } from "../componentes/ia/Pensando";
import { ArteDaConversa, ehArteDaConversa } from "../componentes/ArteDaConversa";
import { ArteCriada, ehArteCriada } from "../componentes/ArteCriada";
import { EscolhaDeArtes, ehParteComArtes } from "../componentes/EscolhaDeArtes";
import { Raciocinio } from "../componentes/ia/Raciocinio";
import { Markdown } from "../componentes/Markdown";
import { apiMensagens, criarApagarMensagem, type Historico, textoDaMensagem, tirarTurno } from "../componentes/mensagem/apagar";
import { BlocoDaMensagem, EditorDeMensagem, TrocaDeEdicao } from "../componentes/mensagem/BlocoDaMensagem";
import { mostrarAviso } from "../componentes/menu/Avisos";
import { pilhaDeDesfazer } from "../estado/desfazer";
import { devolverFoco, PainelLateral } from "../componentes/PainelLateral";
import { PainelTarefa } from "../componentes/PainelTarefa";
import { ArtesDoPasso, Passos, trechosDe } from "../componentes/Passos";
import { BarraDaEscolha, SoltarAqui } from "../componentes/referencias/Barra";
import { dadosDa, useEscolha } from "../componentes/referencias/escolha";
import { Fila } from "../componentes/referencias/Fila";
import { GuardarNaBiblioteca } from "../componentes/referencias/Guardar";
import { useImagensSoltas } from "../componentes/referencias/soltas";
import { recarregarBots, useEquipe } from "../bots";
import { Chevron } from "../componentes/ia/Raciocinio";
import { Check } from "../componentes/Passos";
import { estadoDe, type EstadoBot, type EstadosDaEquipe } from "../equipe";
import { criarEscolhaDoBot, type EscolhaDoBot } from "../escolhaDoBot";
import { navegar } from "../rota";
import { criarTransporte } from "../transporte";
import { ehCampo, executar, useAtalho } from "../teclado/motor";
import { type BotId, botDaDelegacao, ehAprovacao, ehDelegacao, mudaAEquipe, type ConversaComMensagens, type Mensagem, type Parte, type ParteDelegacao, type Passo, type Pessoa } from "../tipos";

export interface Vivo {
  mensagens: readonly Mensagem[];
  respondendo: boolean;
  /** Quem responde a conversa aberta. */
  bot: BotId;
}

interface Props {
  id: string;
  /** A escolha de bot da conversa de "/"; null numa conversa que já existe. */
  escolha: EscolhaDoBot | null;
  /** O bot que a lista de conversas já conhece, para o cabeçalho enquanto a conversa carrega. */
  botDaLista: BotId | null;
  /** O Shell usa para o status da equipe na barra lateral. */
  aoMudar: (vivo: Vivo) => void;
  /** Fim de um turno: o Shell relê conversas e atividade. */
  aoTerminarTurno: () => void;
  abrirMenu: () => void;
  estados: EstadosDaEquipe;
}

export function TelaConversa(props: Props) {
  const [carga] = useApi<ConversaComMensagens>(props.escolha ? null : `/api/conversas/${props.id}`);
  const bot = props.botDaLista ?? "chefe";
  if (props.escolha) return <Chat {...props} escolha={props.escolha} inicial={[]} titulo={null} dono={null} />;
  if (carga.estado === "carregando") return <Cabecalho abrirMenu={props.abrirMenu} bot={bot} estado={estadoDe(props.estados, bot)} titulo={null} />;
  if (carga.estado === "erro")
    return (
      <div className="flex flex-1 flex-col">
        <Cabecalho abrirMenu={props.abrirMenu} bot={bot} estado={estadoDe(props.estados, bot)} titulo={null} />
        <div className="grid flex-1 place-items-center px-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <h1 className="text-lg font-semibold">Conversa não encontrada</h1>
            <p className="text-tinta-2">Ela pode ter sido apagada, ou é de outra pessoa.</p>
            <a
              href="/"
              onClick={(e) => (e.preventDefault(), navegar("/"))}
              className="pressiona rounded-full bg-tinta px-4 py-2 font-medium text-sobre-tinta"
            >
              Novo pedido
            </a>
          </div>
        </div>
      </div>
    );
  return <ConversaSalva {...props} dados={carga.dados} />;
}

/** Uma conversa que já existe responde sempre com o bot dela: a escolha nasce travada. */
function ConversaSalva({ dados, ...props }: Props & { dados: ConversaComMensagens }) {
  const [escolha] = useState(() => criarEscolhaDoBot(dados.conversa.botId, { travada: true }));
  return <Chat {...props} escolha={escolha} inicial={dados.mensagens} titulo={dados.conversa.titulo} dono={dados.dono} />;
}

/** O título da conversa em cima e, embaixo, o bot e o que ele está fazendo. Sem título ainda, o nome do bot. */
function Cabecalho({
  abrirMenu,
  bot,
  estado,
  titulo,
  dono = null,
}: {
  abrirMenu: () => void;
  bot: BotId;
  estado: EstadoBot;
  titulo: string | null;
  dono?: Pessoa | null;
}) {
  const { nome, descricao } = useEquipe().de(bot);
  const ativo = estado.tipo !== "parado";
  useEffect(() => {
    document.title = titulo ? `${titulo} · EM Marketing` : "EM Marketing";
  }, [titulo]);
  return (
    <header className="vidro sticky top-0 z-10 flex items-center gap-3 bg-fundo/72 px-4 py-3 backdrop-blur-xl backdrop-saturate-180 sm:px-6">
      <BotaoMenu abrir={abrirMenu} />
      <Avatar bot={bot} tamanho={34} estado={estado.tipo} anel="var(--color-fundo)" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate leading-tight font-semibold">{titulo ?? nome}</span>
        <span aria-live="polite" className="truncate text-xs text-tinta-3">
          {titulo ? nome : ativo ? null : descricao}
          {dono && ` · conversa de ${dono.nome}`}
          {titulo && ativo && " · "}
          {ativo && <span className={estado.tipo === "trabalhando" ? "brilho" : undefined}>{estado.texto}</span>}
        </span>
      </span>
    </header>
  );
}

/** O estado vazio de uma conversa: o bot que vai responder e as sugestões dele, de /api/bots. */
function Sugestoes({ bot, enviar }: { bot: BotId; enviar: (t: string) => void }) {
  const { nome } = useEquipe().de(bot);
  const [bots] = useApi<{ id: string; sugestoes: string[] }[]>("/api/bots");
  const sugestoes = bots.estado === "pronto" ? (bots.dados.find((b) => b.id === bot)?.sugestoes ?? []) : [];
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-12 text-center">
      <Avatar bot={bot} tamanho={56} />
      <h1 className="text-2xl font-semibold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">
        {bot === "chefe" ? `Novo pedido para ${nome}` : `Conversa com ${nome}`}
      </h1>
      <ul className="flex max-w-xl flex-wrap justify-center gap-2">
        {sugestoes.map((s) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => enviar(s)}
              className="pressiona cursor-pointer rounded-full border border-linha-forte px-4 py-2 text-[13px] text-tinta-2 hover:bg-hover hover:text-tinta"
            >
              {s}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Quem vai responder, no composer de uma conversa nova. Um menu de opções: clique ou Enter
 * abre, as setas escolhem. Some na primeira mensagem, quando o bot fica.
 */
function SeletorDeBot({ escolha }: { escolha: EscolhaDoBot }) {
  const bot = useSyncExternalStore(escolha.assinar, escolha.ler);
  const nomes = useEquipe();
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Quem responde: ${nomes.de(bot).nome}. Trocar o bot`}
        className="pressiona -ml-2 flex h-9 max-w-[60vw] min-w-0 cursor-pointer items-center gap-2 rounded-full px-2.5 text-[13px] font-medium text-tinta-2 hover:bg-hover hover:text-tinta data-popup-open:bg-hover data-popup-open:text-tinta sm:max-w-xs"
      >
        <Avatar bot={bot} tamanho={18} anel="var(--color-superficie)" />
        <span className="truncate">Para {nomes.de(bot).nome}</span>
        <Chevron aberto={false} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={6} className="z-[60]">
          <Menu.Popup className="menu-popup w-[min(340px,calc(100vw-32px))] rounded-cartao border border-linha bg-superficie p-1.5 shadow-[0_8px_28px_rgb(15_13_10/0.12),0_1px_3px_rgb(15_13_10/0.06)] outline-none">
            <Menu.RadioGroup value={bot} onValueChange={(b: BotId) => escolha.escolher(b)}>
              {nomes.lista.map(({ id }) => (
                <Menu.RadioItem
                  key={id}
                  value={id}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 outline-none select-none data-highlighted:bg-hover"
                >
                  <Avatar bot={id} tamanho={20} anel="var(--color-superficie)" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{nomes.de(id).nome}</span>
                    <span className="truncate text-xs text-tinta-3">{nomes.de(id).descricao}</span>
                  </span>
                  <Menu.RadioItemIndicator className="flex-none text-tinta">
                    <Check />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Uma mensagem longa (um briefing colado, um texto inteiro) fica em dez linhas até pedir o resto. */
const LONGA = 700;

/** O balão de quem pediu. As imagens coladas no pedido vêm em cima, cada uma com o próprio Guardar na Biblioteca. */
function BalaoDoUsuario({ texto, coladas }: { texto: string; coladas: readonly string[] }) {
  const [tudo, setTudo] = useState(false);
  const longa = texto.length > LONGA || texto.split("\n").length > 10;
  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      {coladas.length > 0 && (
        <ul aria-label="Imagens coladas no pedido" className="mb-0.5 flex max-w-full flex-wrap justify-end gap-3">
          {coladas.map((chave) => (
            <li key={chave} className="flex flex-col items-end gap-1.5">
              <a href={apiImagensDoPedido.url(chave)} target="_blank" rel="noreferrer" className="block rounded-cartao">
                <img
                  src={apiImagensDoPedido.url(chave)}
                  alt="Imagem colada no pedido. Abre em outra aba"
                  className="block h-[132px] w-[176px] rounded-cartao bg-painel object-cover shadow-[0_0_0_0.5px_var(--color-separador)]"
                />
              </a>
              <GuardarNaBiblioteca chave={chave} />
            </li>
          ))}
        </ul>
      )}
      <div data-balao className="max-w-full rounded-balao border border-linha bg-ativo px-4 py-2.5 whitespace-pre-line [overflow-wrap:anywhere]">
        <p className={longa && !tudo ? "line-clamp-[10]" : undefined}>{texto}</p>
      </div>
      {longa && (
        <button
          type="button"
          aria-expanded={tudo}
          onClick={() => setTudo((t) => !t)}
          className="pressiona cursor-pointer rounded-full px-3 py-1 text-[13px] font-medium text-tinta-2 hover:bg-hover hover:text-tinta"
        >
          {tudo ? "Mostrar menos" : "Mostrar tudo"}
        </button>
      )}
    </div>
  );
}

/**
 * Mantém a lista no fim enquanto o usuário já está no fim; se ele subiu para ler, não puxa.
 * O fim só existe depois da primeira mensagem, então o observador liga quando o elemento aparece.
 * `forcar` desce na próxima mudança mesmo com o usuário lá em cima, para a mensagem que ele mandou aparecer.
 */
function useGrudaNoFim(deps: readonly unknown[]) {
  const [fim, setFim] = useState<HTMLDivElement | null>(null);
  const noFim = useRef(true);
  const forcado = useRef(false);
  useEffect(() => {
    if (!fim) return;
    const obs = new IntersectionObserver(([e]) => (noFim.current = e?.isIntersecting ?? true), { rootMargin: "0px 0px 160px 0px" });
    obs.observe(fim);
    return () => obs.disconnect();
  }, [fim]);
  useLayoutEffect(() => {
    if (!noFim.current && !forcado.current) return;
    forcado.current = false;
    fim?.scrollIntoView({ block: "end" });
  }, [fim, ...deps]);
  return { ref: setFim, forcar: () => void (forcado.current = true) };
}

function Chat({
  id,
  escolha,
  inicial,
  titulo,
  aoMudar,
  aoTerminarTurno,
  abrirMenu,
  estados,
  dono,
}: Omit<Props, "escolha" | "botDaLista"> & { escolha: EscolhaDoBot; inicial: Mensagem[]; titulo: string | null; dono: Pessoa | null }) {
  const [transporte] = useState(() => criarTransporte(escolha));
  const bot = useSyncExternalStore(escolha.assinar, escolha.ler);
  const travada = useSyncExternalStore(escolha.assinar, escolha.travada);
  // Editar e refazer cortam o histórico local antes do pedido; se o servidor recusar, a tela volta a este retrato.
  const pendente = useRef<{ antes: Mensagem[]; edicao?: { id: string; texto: string; volta: Volta } } | null>(null);
  const chat = useChat<Mensagem>({
    id,
    messages: inicial,
    transport: transporte,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onFinish: ({ message }) => {
      pendente.current = null;
      aoTerminarTurno();
      if (message.parts.some(mudaAEquipe)) void recarregarBots();
    },
    onError: (e) => {
      const p = pendente.current;
      pendente.current = null;
      const motivo = recusa(e);
      if (!p || motivo === null) return;
      historico.escrever(p.antes);
      chatAtual.current.clearError();
      if (p.edicao) {
        // A recusa pode chegar antes do foco ir para a mensagem: o editor reaberto fica com ele.
        setFoco(null);
        setEditando({ ...p.edicao, largura: larguraDe(p.edicao.id), erro: motivo, vez: performance.now() });
      } else mostrarAviso({ tipo: "erro", texto: motivo });
    },
    throttle: 50,
  });
  const respondendo = chat.status === "submitted" || chat.status === "streaming";
  const nomes = useEquipe();

  // O histórico que apagar, desfazer e a volta de uma edição recusada leem e escrevem. A leitura vê a
  // escrita na hora, antes do próximo render.
  const chatAtual = useRef(chat);
  chatAtual.current = chat;
  const mensagensAtuais = useRef(chat.messages);
  mensagensAtuais.current = chat.messages;
  const [voltando] = useState(() => new Set<string>());
  const [historico] = useState<Historico>(() => ({
    ler: () => mensagensAtuais.current,
    escrever(novas) {
      const atuais = new Set(mensagensAtuais.current.map((m) => m.id));
      for (const m of novas) if (!atuais.has(m.id)) voltando.add(m.id);
      mensagensAtuais.current = novas;
      chatAtual.current.setMessages(novas);
    },
    ocupado: () => ["submitted", "streaming"].includes(chatAtual.current.status),
  }));
  const apagarNoServidor = useMemo(() => criarApagarMensagem(id, historico, apiMensagens, pilhaDeDesfazer, mostrarAviso), [id, historico]);
  const jaEstavam = useMemo(() => new Set(inicial.map((m) => m.id)), [inicial]);
  const fim = useGrudaNoFim([chat.messages, chat.error]);

  const [painel, setPainel] = useState<string | null>(null);
  const origem = useRef<HTMLElement | null>(null);
  const delegacoes = useMemo(
    () =>
      new Map(
        chat.messages.flatMap((m) => m.parts.filter(ehDelegacao)).flatMap((p) => (tarefaIdDa(p) ? [[tarefaIdDa(p)!, p] as const] : [])),
      ),
    [chat.messages],
  );

  useEffect(() => aoMudar({ mensagens: chat.messages, respondendo, bot }), [chat.messages, respondendo, bot, aoMudar]);

  const [porTeclado, setPorTeclado] = useState(false);
  function abrir(tarefaId: string, de: HTMLElement, teclado = false) {
    origem.current = de;
    setPorTeclado(teclado);
    setPainel((atual) => (atual === tarefaId ? null : tarefaId));
  }
  const fechar = useCallback((teclado = false) => {
    setPorTeclado(teclado);
    setPainel(null);
    devolverFoco(origem.current);
  }, []);

  // O que a pessoa marcou e colou vai com a próxima mensagem que ela escreve, só para bots que geram artes.
  const escolhaDoPedido = useEscolha();
  const geraArtes = nomes.de(bot).geraArtes;
  const soltando = useImagensSoltas(escolhaDoPedido.colar, geraArtes);

  function enviar(t: string, { comEscolha = true } = {}) {
    // O composer já espera; uma sugestão clicada no meio do envio da imagem passaria sem ela.
    const espera = comEscolha && geraArtes ? escolhaDoPedido.espera : null;
    if (espera)
      return mostrarAviso({ tipo: "erro", texto: espera === "subindo" ? "Espere a imagem terminar de subir." : "Uma imagem não subiu. Tente de novo ou tire a imagem do pedido." });
    if (!travada && chat.messages.length === 0) navegar(`/c/${id}`, { substituir: true });
    fim.forcar();
    const dados = comEscolha && geraArtes ? dadosDa(escolhaDoPedido.escolha) : null;
    if (!dados) return void chat.sendMessage({ text: t });
    escolhaDoPedido.limpar();
    void chat.sendMessage({ parts: [{ type: "text", text: t }, { type: "data-referencias", data: dados }] });
  }

  // Responder duas vezes ao mesmo pedido publicaria duas vezes: clique, A e R passam por aqui.
  const respondidas = useRef(new Set<string>());
  const [, renderizar] = useReducer((n: number) => n + 1, 0);
  const responder = async (approvalId: string, aprovado: boolean) => {
    if (respondidas.current.has(approvalId)) return;
    respondidas.current.add(approvalId);
    renderizar();
    if (aprovado && !(await (antesDeAprovar.get(approvalId)?.() ?? true))) {
      respondidas.current.delete(approvalId);
      renderizar();
      return;
    }
    void chat.addToolApprovalResponse({ id: approvalId, approved: aprovado });
  };
  const pendentes = aprovacoesPendentes(chat.messages, respondidas.current);
  const cartaoDe = (approvalId: string) => document.querySelector<HTMLElement>(`[data-aprovacao="${CSS.escape(approvalId)}"]`);

  /** A ou R no cartão focado. Sem pedido pendente ali, a tecla segue adiante. */
  const decidirFocado = (aprovado: boolean) => () => {
    const id = document.activeElement?.closest<HTMLElement>("[data-aprovacao]")?.dataset.aprovacao;
    if (!id || !pendentes.includes(id)) return false;
    void responder(id, aprovado);
  };
  useAtalho("aprovar", decidirFocado(true));
  useAtalho("recusar", decidirFocado(false));

  // Um pedido novo, chegado agora, recebe o foco para A ou R valerem na hora. Quem está digitando
  // ou com a paleta aberta não perde o foco; Esc no composer leva ao cartão.
  const vistas = useRef(new Set(aprovacoesPendentes(inicial, new Set())));
  const novo = pendentes.find((p) => !vistas.current.has(p));
  useEffect(() => {
    if (!novo) return;
    vistas.current.add(novo);
    const foco = document.activeElement;
    if (ehCampo(foco) || foco?.closest('[data-teclado="isolado"], [aria-modal="true"]')) return;
    cartaoDe(novo)?.focus();
  }, [novo]);
  const aoTeclar = (e: React.KeyboardEvent) => {
    const alvo = pendentes.at(-1);
    if (e.key !== "Escape" || !alvo || !(e.target instanceof HTMLTextAreaElement)) return;
    e.preventDefault();
    cartaoDe(alvo)?.focus();
  };

  useAtalho("painel-tarefas", () => {
    if (painel) return fechar(true);
    const ultima = [...delegacoes.keys()].at(-1);
    if (!ultima) return false;
    abrir(ultima, document.querySelector<HTMLElement>(`[data-abre-tarefa="${CSS.escape(ultima)}"]`) ?? (document.activeElement as HTMLElement), true);
  });
  useAtalho("focar-composer", () => document.getElementById("mensagem")?.focus());

  // Editar, apagar e navegar pelas mensagens.
  const bloqueio = respondendo ? "Espere o bot terminar de responder." : null;
  const [editando, setEditando] = useState<Edicao | null>(null);
  const [atual, setAtual] = useState<string | null>(null);
  const [foco, setFoco] = useState<Volta | null>(null);
  const [aviso, setAviso] = useState("");
  const ultimaId = chat.messages.at(-1)?.id;
  const tabulavel = chat.messages.some((m) => m.id === atual) ? atual : ultimaId;

  useEffect(() => {
    if (!foco) return;
    setFoco(null);
    const alvo =
      foco === "composer"
        ? document.getElementById("mensagem")
        : document.querySelector<HTMLElement>(`[data-mensagem="${CSS.escape(foco)}"]:not([data-saindo])`);
    alvo?.focus({ preventScroll: true });
  }, [foco]);

  function editar(mensagemId: string, volta: Volta = mensagemId) {
    const m = chat.messages.find((x) => x.id === mensagemId);
    if (!m || m.role !== "user" || respondendo) return false;
    setEditando({ id: mensagemId, texto: textoDaMensagem(m), largura: larguraDe(mensagemId), erro: null, volta, vez: performance.now() });
  }
  function fecharEdicao() {
    if (editando) setFoco(editando.volta);
    setEditando(null);
  }
  function salvarEdicao(textoNovo: string) {
    if (!editando || respondendo) return;
    const original = textoDaMensagem(chat.messages.find((m) => m.id === editando.id)!);
    if (textoNovo === original.trim()) return fecharEdicao();
    pendente.current = { antes: chat.messages, edicao: { id: editando.id, texto: textoNovo, volta: editando.volta } };
    setFoco(editando.id);
    setEditando(null);
    // A escolha vai junto: o servidor apaga a resposta que a usou, e ela volta a valer para a nova.
    const escolhaDaMensagem = chat.messages.find((m) => m.id === editando.id)!.parts.filter((p) => p.type === "data-referencias");
    void chat.sendMessage({ parts: [{ type: "text", text: textoNovo }, ...escolhaDaMensagem], messageId: editando.id });
  }
  function refazer(mensagemId: string) {
    if (respondendo) return;
    pendente.current = { antes: chat.messages };
    setFoco(mensagemId === ultimaId ? "composer" : mensagemId);
    void chat.regenerate({ messageId: mensagemId });
  }
  function apagar(mensagemId: string) {
    if (respondendo) return false;
    const r = tirarTurno(chat.messages, mensagemId)?.remocao;
    if (!r) return false;
    if (editando && r.removidas.some((m) => m.id === editando.id)) setEditando(null);
    setFoco(r.antesDe ?? r.depoisDe ?? "composer");
    void apagarNoServidor(mensagemId);
  }
  /** Refazer só a última resposta, logo depois de uma mensagem sua: é o que o servidor sabe responder de novo sem apagar turnos. */
  const refazivel = (i: number) => i === chat.messages.length - 1 && chat.messages[i]!.role === "assistant" && chat.messages[i - 1]?.role === "user";

  const focada = () => {
    const mensagemId = document.activeElement?.closest<HTMLElement>("[data-mensagem]")?.dataset.mensagem;
    return chat.messages.findIndex((m) => m.id === mensagemId);
  };
  const andar = (passo: 1 | -1) => () => {
    const itens = [...document.querySelectorAll<HTMLElement>("[data-mensagem]:not([data-saindo])")];
    const daqui = document.activeElement?.closest<HTMLElement>("[data-mensagem]");
    const i = daqui ? itens.indexOf(daqui) : -1;
    const alvo = i < 0 ? itens.at(passo === 1 ? 0 : -1) : itens[i + passo];
    alvo?.focus({ preventScroll: true });
    alvo?.scrollIntoView({ block: "nearest" });
  };
  const temMensagens = chat.messages.length > 0;
  useAtalho("mensagem-proxima", andar(1), temMensagens);
  useAtalho("mensagem-anterior", andar(-1), temMensagens);
  useAtalho("mensagem-editar", () => editar(chat.messages[focada()]?.id ?? ""));
  useAtalho("mensagem-apagar", () => apagar(chat.messages[focada()]?.id ?? ""));
  useAtalho("mensagem-refazer", () => {
    const i = focada();
    if (!refazivel(i) || respondendo) return false;
    refazer(chat.messages[i]!.id);
  });
  const minhaUltima = chat.messages.findLast((m) => m.role === "user");
  useAtalho("mensagem-editar-ultima", () => editar(minhaUltima?.id ?? "", "composer"), !!minhaUltima);

  const erro = chat.error ? lerErro(chat.error) : null;
  const ultima = chat.messages.at(-1);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      {soltando && <SoltarAqui />}
      <main id="conteudo" onKeyDown={aoTeclar} className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        <Cabecalho abrirMenu={abrirMenu} bot={bot} estado={estadoDe(estados, bot)} titulo={titulo} dono={dono} />
        {chat.messages.length === 0 ? (
          <Sugestoes bot={bot} enviar={enviar} />
        ) : (
          <div
            data-escopo="conversa"
            aria-label="Mensagens"
            role="region"
            className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 pt-6 pb-12 text-base/relaxed sm:px-6"
          >
            <AnimatePresence initial={false}>
              {chat.messages.map((m, i) => (
                <BlocoDaMensagem
                  key={m.id}
                  id={m.id}
                  papel={m.role === "user" ? "user" : "assistant"}
                  rotulo={m.role === "user" ? (dono ? "Mensagem" : "Sua mensagem") : `Resposta de ${nomes.de(bot).nome}`}
                  atual={m.id === tabulavel}
                  nova={!jaEstavam.has(m.id) && !voltando.has(m.id)}
                  voltando={voltando.has(m.id)}
                  bloqueio={bloqueio}
                  texto={textoDaMensagem(m)}
                  editando={editando?.id === m.id}
                  editar={m.role === "user" ? () => editar(m.id) : undefined}
                  refazer={refazivel(i) ? () => refazer(m.id) : undefined}
                  apagar={() => apagar(m.id)}
                  // O leitor de tela não repete um texto igual: copiar de novo alterna o ponto final.
                  copiada={() => setAviso(aviso === "Mensagem copiada." ? "Mensagem copiada" : "Mensagem copiada.")}
                  aoFocar={() => setAtual(m.id)}
                >
                  {m.role === "user" ? (
                    <TrocaDeEdicao editando={editando?.id === m.id}>
                      <BalaoDoUsuario texto={textoDaMensagem(m)} coladas={coladasDa(m)} />
                      {editando?.id === m.id && (
                        <EditorDeMensagem
                          key={editando.vez}
                          inicial={editando.texto}
                          largura={editando.largura}
                          erro={editando.erro}
                          bloqueio={bloqueio}
                          salvar={salvarEdicao}
                          cancelar={fecharEdicao}
                        />
                      )}
                    </TrocaDeEdicao>
                  ) : (
                    trechosDe(m.parts, ehPassoSolto).map((t) =>
                      t.tipo === "passos" ? (
                        <Passos key={t.chave} passos={t.passos} className="text-sm" extra={imagemDoPasso} />
                      ) : (
                        <ParteDoChefe
                          key={t.chave}
                          parte={t.parte}
                          noAr={respondendo && m === ultima}
                          escolher={!respondendo && m === ultima ? (n) => enviar(`Quero a variação ${n}.`, { comEscolha: false }) : null}
                          versao={`${chat.messages.length}-${respondendo}`}
                          painel={painel}
                          abrir={abrir}
                          responder={responder}
                          respondidas={respondidas.current}
                        />
                      ),
                    )
                  )}
                </BlocoDaMensagem>
              ))}
            </AnimatePresence>
            {/* Um loader só, montado o turno inteiro: o tempo não zera entre um passo e outro. */}
            {respondendo && <Pensando />}
            {erro && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-cartao border border-linha bg-superficie px-4 py-3 text-sm"
              >
                <span className="text-erro">{erro}</span>
                <button
                  type="button"
                  onClick={() => chat.regenerate()}
                  className="pressiona ml-auto cursor-pointer rounded-full bg-linha px-3 py-1.5 text-[13px] font-medium hover:bg-linha-forte"
                >
                  Tentar de novo
                </button>
              </div>
            )}
            <div ref={fim.ref} />
          </div>
        )}
        <Composer
          rotulo={`Mensagem para ${nomes.de(bot).nome}`}
          placeholder={bot === "chefe" ? "O que vamos postar?" : `Escreva para ${nomes.de(bot).nome}`}
          extra={
            <>
              {chat.messages.length === 0 && !travada && <SeletorDeBot escolha={escolha} />}
              {geraArtes && <BarraDaEscolha controle={escolhaDoPedido} />}
            </>
          }
          fila={geraArtes && <Fila controle={escolhaDoPedido} />}
          esperando={geraArtes && escolhaDoPedido.espera !== null}
          respondendo={respondendo}
          aoSubirVazio={() => executar("mensagem-editar-ultima")}
          enviar={enviar}
          parar={() => {
            pararResposta(id).catch(() => mostrarAviso({ tipo: "erro", texto: "Não deu para parar o bot no servidor. Ele vai terminar a resposta sozinho." }));
            chat.stop();
          }}
        />
      </main>
      <p role="status" className="sr-only">
        {aviso}
      </p>
      <PainelLateral aberto={!!painel} rotulo="Tarefa" fechar={fechar} instantaneo={porTeclado}>
        {painel && <PainelTarefa tarefaId={painel} parte={delegacoes.get(painel)} fechar={() => fechar()} />}
      </PainelLateral>
    </div>
  );
}

function ParteDoChefe({
  parte,
  noAr,
  painel,
  abrir,
  responder,
  respondidas,
  escolher,
  versao,
}: {
  parte: Parte;
  /** Muda a cada mensagem e a cada fim de resposta: o cartão do ajuste relê o estado do post nessa hora. */
  versao: string;
  /** Manda a variação escolhida; null quando a conversa já passou das artes desta parte. */
  escolher: ((variante: number) => void) | null;
  /** A mensagem desta parte ainda está chegando. */
  noAr: boolean;
  painel: string | null;
  abrir: (tarefaId: string, origem: HTMLElement) => void;
  responder: (id: string, aprovado: boolean) => void;
  respondidas: ReadonlySet<string>;
}) {
  if (parte.type === "reasoning") return <Raciocinio texto={parte.text} ativo={noAr && parte.state === "streaming"} />;
  if (parte.type === "text") {
    const digitando = noAr && parte.state === "streaming";
    return parte.text.trim() || digitando ? <Markdown texto={parte.text} digitando={digitando} className="max-w-[68ch] text-corpo" /> : null;
  }
  if (ehParteComArtes(parte)) return <EscolhaDeArtes parte={parte} escolher={escolher} />;
  if (ehArteDaConversa(parte)) return <ArteDaConversa parte={parte} versao={versao} />;
  if (ehArteCriada(parte)) return <ArteCriada parte={parte} />;
  if (ehDelegacao(parte)) {
    const quem = botDaDelegacao(parte as ParteDelegacao);
    return quem && <CartaoTarefa parte={parte as ParteDelegacao} bot={quem} aberta={painel === tarefaIdDa(parte)} abrir={abrir} />;
  }
  if (ehAprovacao(parte))
    return <CartaoAprovacao parte={parte} respondida={parte.state === "approval-requested" && respondidas.has(parte.approval.id)} responder={responder} />;
  return null;
}

/** A foto real que o Chefe usa direto aparece no passo. A story tem o cartão de ArteDaConversa. */
const imagemDoPasso = (p: Passo) => (p.ferramenta === "usar_foto" ? <ArtesDoPasso passo={p} /> : null);

/** As tools do Chefe que não têm cartão próprio viram passos. */
const ehPassoSolto = (p: Parte) => !ehDelegacao(p) && !ehAprovacao(p) && !ehParteComArtes(p) && !(ehArteDaConversa(p) && temArte(p)) && !ehArteCriada(p);

/** O ajuste e a story viram cartão só quando trazem a imagem; enquanto rodam ou se falham, ficam na lista de passos. */
const temArte = (p: Parte) => "state" in p && p.state === "output-available" && typeof p.output === "object" && p.output !== null && "url" in p.output && !!p.output.url;

/** As chaves das imagens coladas que vieram com a mensagem. */
const coladasDa = (m: Mensagem) => m.parts.flatMap((p) => (p.type === "data-referencias" ? p.data.coladas : []));

/** Para onde o foco volta quando a edição fecha: a mensagem, ou o composer quando o ↑ abriu a edição de lá. */
type Volta = string | "composer";

interface Edicao {
  id: string;
  texto: string;
  largura: number;
  erro: string | null;
  volta: Volta;
  /** Cada abertura monta um editor novo, com o próprio rascunho e o foco, mesmo se a anterior ainda está saindo. */
  vez: number;
}

const larguraDe = (mensagemId: string) =>
  document.querySelector<HTMLElement>(`[data-mensagem="${CSS.escape(mensagemId)}"] [data-balao]`)?.offsetWidth ?? 0;

/** O servidor recusou o pedido antes de responder (400, 409): o corpo é {erro}. Um erro no meio do stream não é recusa. */
function recusa(e: Error): string | null {
  try {
    return (JSON.parse(e.message) as { erro?: string }).erro ?? null;
  } catch {
    return null;
  }
}

/** O transporte joga o corpo da resposta como mensagem; o servidor manda {erro}. */
function lerErro(e: Error): string {
  try {
    const corpo = JSON.parse(e.message) as { erro?: string };
    if (corpo.erro) return corpo.erro;
  } catch {}
  return e.message ? `Não deu para continuar: ${e.message}` : "Algo deu errado. Tente de novo.";
}
