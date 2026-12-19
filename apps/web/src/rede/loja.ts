import type { AcaoJogador, Cadeira } from '@truco/engine';
import type { ResultadoDenuncia } from '../componentes/Denunciar';
import { type Fala, type MsgAcao, type MsgAvatares, type MsgBatida, type MsgChat, type MsgErro, type MsgEstado, type MsgFala, type MsgProvocacao, type MsgSinal, SAIDA_CADEIRA_PERDIDA, SAIDA_CONTA_SUSPENSA, SAIDA_PARTIDA_CANCELADA, type Sinal } from '@truco/protocolo';
import { type Evento, FALA_TEXTO, type NovoEvento, textoDaAcao } from '../logica/eventos';
import { resumoDaVolta } from '../logica/volta';

/**
 * O mínimo de um `Room` do @colyseus/sdk 0.18 que a loja usa. O `Room` real satisfaz
 * isto (e os testes usam uma sala falsa).
 */
export interface SalaLike {
  readonly roomId: string;
  readonly reconnectionToken: string;
  onMessage(tipo: string, cb: (payload: any) => void): unknown;
  onLeave(cb: (code: number, reason?: string) => void): unknown;
  onDrop(cb: (code: number, reason?: string) => void): unknown;
  onReconnect(cb: () => void): unknown;
  send(tipo: string, payload?: unknown): void;
  leave(consented?: boolean): Promise<number>;
}

/** Todas as mensagens servidor → cliente; os handlers são registrados antes de `sincronizar`. */
export const TIPOS_MENSAGEM = ['estado', 'avatares', 'acao', 'sinal', 'fala', 'erro', 'chat', 'batida', 'denuncia', 'provocacao'] as const;

/** Uma mensagem `acao` recebida, para as animações (o `id` só cresce). */
export interface Movimento {
  id: number;
  msg: MsgAcao;
}

export type Status = 'fora' | 'conectando' | 'na-mesa' | 'reconectando';

export interface EstadoLoja {
  status: Status;
  /** Último `estado` do servidor (null antes do primeiro e durante a queda). */
  msg: MsgEstado | null;
  /**
   * Durante a queda (e a nova tentativa na mesma sala): o último `estado` visto, SÓ para manter
   * a mesa na tela, esmaecida e sem comandos. Nunca libera ações; o próximo `estado` o apaga.
   */
  estadoAnterior?: MsgEstado | null;
  /**
   * Feed efêmero (balões, sinais), do mais antigo ao mais novo. Não depende da ordem
   * em relação ao `estado`: o `sinal` dos bots pode chegar antes do `estado` da mão nova.
   */
  eventos: Evento[];
  /** Toast: erro (padrão) ou `tipo: 'aviso'` (informativo, ex.: o que aconteceu durante a queda). */
  erro: { id: number; mensagem: string; tipo?: 'aviso' } | null;
  /** Chat da mesa privada (últimas 50). */
  chat: MsgChat[];
  /** Provocações recebidas (as últimas), com a hora em que chegaram, para a animação. */
  provocacoes?: (MsgProvocacao & { em: number })[];
  /** Resposta da última denúncia (F6.5); o `id` muda a cada uma. */
  denuncia?: { id: number; resultado: ResultadoDenuncia } | null;
  /** `roomId` da sala atual (código do convite da mesa privada). */
  salaId: string | null;
  /** Última batida na mesa (animação); `id` muda a cada uma, `em` = epoch ms local de chegada. */
  batida?: (MsgBatida & { id: number; em: number }) | null;
  /** Últimas mensagens `acao` (até 20), na ordem; ausente = nenhuma. As animações do ritual leem daqui. */
  movimentos?: Movimento[];
}

export interface OpcoesLoja {
  agora?: () => number;
  /** Guarda/apaga o `reconnectionToken` (sessionStorage na app real). */
  persistirToken?: (token: string | null) => void;
  maxEventos?: number;
  /**
   * Mesa ranqueada cancelada antes de começar (`SAIDA_PARTIDA_CANCELADA`: alguém não
   * apareceu). Com isto, a loja avisa que está voltando à fila e chama (a app real entra
   * na fila de novo com as mesmas opções); sem, só avisa do cancelamento.
   */
  aoCancelarRanqueada?: () => void;
}

/** `CloseCode.CONSENTED` do @colyseus/sdk 0.18: saída pedida (leave(true) ou o servidor). */
export const SAIDA_CONSENTIDA = 4000;

/** Aviso de `SAIDA_CADEIRA_PERDIDA`: quem caiu voltou depois que a revanche começou sem ele. */
export const AVISO_CADEIRA_PERDIDA = 'A revanche começou sem você: um bot ficou com a sua cadeira.';

const INICIAL: EstadoLoja = { status: 'fora', msg: null, eventos: [], erro: null, chat: [], salaId: null, movimentos: [] };

export function criarLoja(o: OpcoesLoja = {}) {
  const agora = o.agora ?? Date.now;
  const persistir = o.persistirToken ?? (() => {});
  const maxEventos = o.maxEventos ?? 30;

  let estado: EstadoLoja = INICIAL;
  let sala: SalaLike | null = null;
  let seq = 0;
  let aguardandoEstadoAposReconexao = false;
  /** Última ação enviada (JSON) e quando: a mesma de novo antes do estado novo é toque duplo. */
  let ultimaAcao: { chave: string; em: number } | null = null;
  /** Fotos enviadas (`data:`) por id: chegam uma vez na mensagem `avatares` (o `estado` leva só o id). */
  const fotos = new Map<string, string>();
  const comFotos = (m: MsgEstado): MsgEstado =>
    m.cadeiras.some((c) => c.avatarId && !c.avatar)
      ? { ...m, cadeiras: m.cadeiras.map((c) => (c.avatarId && !c.avatar ? { ...c, avatar: fotos.get(c.avatarId) ?? null } : c)) }
      : m;
  const ouvintes = new Set<() => void>();

  const mudar = (p: Partial<EstadoLoja>) => {
    estado = { ...estado, ...p };
    for (const f of ouvintes) f();
  };
  const evento = (e: NovoEvento) =>
    mudar({ eventos: [...estado.eventos, { ...e, id: ++seq, em: agora() }].slice(-maxEventos) });
  const erro = (mensagem: string) => mudar({ erro: { id: ++seq, mensagem } });
  const aviso = (mensagem: string) => mudar({ erro: { id: ++seq, mensagem, tipo: 'aviso' } });
  /** `esquecerToken` = false numa queda: um F5 ainda recupera a cadeira (o servidor guarda 300 s). */
  const largar = (esquecerToken = true) => {
    sala = null;
    aguardandoEstadoAposReconexao = false;
    if (esquecerToken) persistir(null);
    mudar({ status: 'fora', msg: null, estadoAnterior: null, eventos: [], chat: [], salaId: null, batida: null, movimentos: [], denuncia: null, provocacoes: [] });
  };
  /** O que continua na tela durante a queda: o estado atual, ou o anterior se já estava caído. */
  const guardarAnterior = () => estado.msg ?? estado.estadoAnterior ?? null;

  function conectar(s: SalaLike): void {
    const antiga = sala;
    sala = s;
    aguardandoEstadoAposReconexao = false;
    // Uma sala antiga ainda aberta seria uma cadeira fantasma: sai dela (o onLeave dela é ignorado).
    if (antiga && antiga !== s) antiga.leave(true).catch(() => {});
    // Todos os handlers ANTES de qualquer envio: mensagem sem handler o SDK descarta.
    s.onMessage('estado', (m: MsgEstado) => {
      if (sala === s) {
        aguardandoEstadoAposReconexao = false;
        ultimaAcao = null;
        // Volta de uma queda: conta o que aconteceu enquanto esteve fora (uma vez, se houve algo).
        const resumo = estado.estadoAnterior ? resumoDaVolta(estado.estadoAnterior, m) : null;
        mudar({ msg: comFotos(m), estadoAnterior: null });
        if (resumo) aviso(resumo);
      }
    });
    s.onMessage('avatares', (a: MsgAvatares) => {
      if (sala !== s || !a || typeof a !== 'object') return;
      for (const [id, foto] of Object.entries(a)) if (typeof foto === 'string' && foto.startsWith('data:')) fotos.set(id, foto);
      // Chegou depois do estado (ex.: outra aba): preenche a mesa que já está na tela.
      if (estado.msg) mudar({ msg: comFotos(estado.msg) });
    });
    s.onMessage('acao', (a: MsgAcao) => {
      if (sala !== s) return;
      mudar({ movimentos: [...(estado.movimentos ?? []), { id: ++seq, msg: a }].slice(-20) });
      const texto = textoDaAcao(a, estado.msg?.visao ?? null);
      if (texto) evento({ tipo: 'acao', de: a.cadeira, texto });
    });
    s.onMessage('fala', (f: MsgFala) => {
      if (sala === s) evento({ tipo: 'fala', de: f.de, texto: FALA_TEXTO[f.fala] ?? String(f.fala) });
    });
    s.onMessage('sinal', (x: MsgSinal) => {
      if (sala === s) evento({ tipo: 'sinal', de: x.de, sinal: x.sinal, interceptado: !!x.interceptado });
    });
    s.onMessage('erro', (e: MsgErro) => {
      if (sala === s) {
        ultimaAcao = null;
        erro(e.mensagem);
      }
    });
    s.onMessage('chat', (m: MsgChat) => {
      if (sala === s) mudar({ chat: [...estado.chat, m].slice(-50) });
    });
    s.onMessage('provocacao', (p: MsgProvocacao) => {
      if (sala === s) mudar({ provocacoes: [...(estado.provocacoes ?? []), { ...p, em: agora() }].slice(-8) });
    });
    s.onMessage('denuncia', (d: { resultado: ResultadoDenuncia }) => {
      if (sala === s) mudar({ denuncia: { id: ++seq, resultado: d.resultado } });
    });
    s.onMessage('batida', (b: MsgBatida) => {
      if (sala === s) mudar({ batida: { ...b, id: ++seq, em: agora() } });
    });
    s.onDrop(() => {
      if (sala === s) {
        aguardandoEstadoAposReconexao = true;
        // A mão pode avançar enquanto o jogador está offline: não exibir
        // cartas, turno ou animações que já não correspondem ao servidor.
        mudar({ status: 'reconectando', msg: null, estadoAnterior: guardarAnterior(), movimentos: [], batida: null });
      }
    });
    s.onReconnect(() => {
      if (sala !== s) return;
      mudar({ status: 'na-mesa' });
      // Comandos só são liberados após receber o estado atualizado do servidor.
      aguardandoEstadoAposReconexao = true;
      // O servidor guarda a resposta até o ACK do join (que o SDK manda logo depois).
      s.send('sincronizar');
      // O SDK 0.18 só troca `reconnectionToken` no `finally`, depois de chamar onReconnect.
      queueMicrotask(() => {
        if (sala === s) persistir(s.reconnectionToken);
      });
    });
    s.onLeave((code) => {
      if (sala !== s) return;
      if (code === SAIDA_CONTA_SUSPENSA) {
        largar(true);
        erro('Sua conta foi suspensa.');
        return;
      }
      if (code === SAIDA_CADEIRA_PERDIDA) {
        largar(true);
        erro(AVISO_CADEIRA_PERDIDA);
        return;
      }
      if (code === SAIDA_PARTIDA_CANCELADA) {
        largar(true);
        if (o.aoCancelarRanqueada) {
          erro('Alguém não apareceu; voltando à fila…');
          o.aoCancelarRanqueada();
        } else {
          erro('Partida ranqueada cancelada: nem todos entraram a tempo');
        }
        return;
      }
      const consentida = code === SAIDA_CONSENTIDA;
      const terminou = estado.msg?.visao?.fase === 'fimPartida';
      if (!consentida && !terminou) {
        // Uma aba móvel pode perder o WebSocket quando fica em segundo plano.
        // Não descarte a mesa nem a cadeira: o token ainda permite voltar.
        aguardandoEstadoAposReconexao = true;
        mudar({ status: 'reconectando', msg: null, estadoAnterior: guardarAnterior(), movimentos: [], batida: null });
        return;
      }
      largar(true);
    });
    persistir(s.reconnectionToken);
    // Nova tentativa na MESMA sala (retry do app depois da queda): a mesa antiga fica na tela
    // até o estado novo chegar. Outra sala começa limpa.
    const anterior = s.roomId === estado.salaId ? guardarAnterior() : null;
    mudar({ status: 'na-mesa', msg: null, estadoAnterior: anterior, eventos: [], chat: [], salaId: s.roomId, batida: null, movimentos: [], denuncia: null, provocacoes: [] });
    s.send('sincronizar');
  }

  const enviarSeConectado = (tipo: string, payload?: unknown) => {
    if (estado.status === 'na-mesa' && !aguardandoEstadoAposReconexao) sala?.send(tipo, payload);
  };

  return {
    subscribe(f: () => void): () => void {
      ouvintes.add(f);
      return () => {
        ouvintes.delete(f);
      };
    },
    getSnapshot: (): EstadoLoja => estado,
    conectar,
    marcarConectando: () => mudar({ status: 'conectando' }),
    marcarReconectando: () => mudar({ status: 'reconectando', msg: null, estadoAnterior: guardarAnterior() }),
    /** Volta ao lobby; com mensagem, mostra o toast. */
    falhouConexao: (mensagem?: string) => {
      mudar({ status: 'fora' });
      if (mensagem) erro(mensagem);
    },
    // Nunca enfileirar comandos enquanto o socket caiu: o estado do turno pode
    // ter mudado. Após reconectar, sincronizar primeiro e aguardar nova ação.
    // Toque duplo (dois toques na mesma carta ou no "Truco!" antes de o estado voltar): a mesma
    // ação só sai de novo depois de um estado novo, de um erro ou de 1,5 s. Ação diferente passa.
    enviarAcao: (a: AcaoJogador) => {
      const chave = JSON.stringify(a);
      if (ultimaAcao && ultimaAcao.chave === chave && agora() - ultimaAcao.em < 1_500) return;
      if (estado.status !== 'na-mesa' || aguardandoEstadoAposReconexao) return;
      ultimaAcao = { chave, em: agora() };
      sala?.send('acao', a);
    },
    enviarSinal: (x: Sinal) => enviarSeConectado('sinal', x),
    enviarFala: (f: Fala) => enviarSeConectado('fala', f),
    enviarSemFamilia: () => enviarSeConectado('semFamilia'),
    enviarPausar: () => enviarSeConectado('pausar'),
    enviarRetomar: () => enviarSeConectado('retomar'),
    enviarRevanche: () => enviarSeConectado('revanche'),
    enviarChat: (texto: string) => enviarSeConectado('chat', texto),
    denunciar: (cadeira: Cadeira, motivo: string) => enviarSeConectado('denunciar', { cadeira, motivo }),
    provocar: (alvo: Cadeira) => enviarSeConectado('provocar', { alvo }),
    /** Logo depois do pedido de seis/nove/doze (o servidor só aceita nessa janela). */
    enviarBatida: (forca: number) => enviarSeConectado('batida', { forca }),
    iniciar: () => enviarSeConectado('iniciar'),
    /**
     * Saída definitiva (o servidor põe um bot no lugar). Larga o estado local antes do
     * `leave`: com o socket meio aberto ele pode demorar, e a UI não deve esperar.
     */
    sair: async (): Promise<void> => {
      const s = sala;
      if (!s) return;
      largar();
      try {
        await s.leave(true);
      } catch {
        // já estamos fora; o servidor trata a queda como saída depois de 300 s
      }
    },
    /** Só mostra um aviso (toast informativo), sem mudar o status da conexão. */
    avisar: (mensagem: string) => aviso(mensagem),
    /** Desiste da recuperação e permite voltar ao lobby manualmente. */
    desistirReconexao: () => largar(true),
    limparErro: (id: number) => {
      if (estado.erro?.id === id) mudar({ erro: null });
    },
  };
}

export type Loja = ReturnType<typeof criarLoja>;
