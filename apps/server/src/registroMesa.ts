import type { AcaoJogador, Cadeira, EstadoPartida, Variante } from '@truco/engine';
import type { Formato } from './api/tipos';
import type { ModoMesa } from './mesa/protocolo';
import { type Contadores, contadoresZerados, contarAcao } from './ranking/estatisticas';
import { limparChat } from './mesa/protocolo';
import { registrarAuditoria } from './repo/auditoria';
import { type AssentoRegistro, encerrarAbandonada, iniciarPartidaComCacife, partidaComEloCongelado, registrarAbandono, terminarPartida } from './repo/partidas';
import type { Servicos } from './servicos';
import { log } from './log';

export interface JogadorSala {
  cadeira: Cadeira;
  /** null = convidado. */
  usuarioId: number | null;
  nome: string;
}

export interface InfoRegistro {
  variante: Variante;
  modo: ModoMesa;
  formato: Formato | null;
  /** Cacife pedido em Fichas (0 = sem). */
  cacife?: number;
}

const CADEIRAS: Cadeira[] = [0, 1, 2, 3];

/**
 * Grava a partida de uma sala. Métodos síncronos; as escritas rodam em fila (uma
 * cadeia de promessas), na ordem das chamadas. Falhas vão para `aoErro` e não param a mesa.
 */
export class RegistroMesa {
  private partidaId: number | null = null;
  private readonly humanos = new Map<Cadeira, JogadorSala>();
  /** Quem abriu a mesa: o primeiro a sentar (undefined = ninguém sentou ainda). Ranqueada é aberta pela fila. */
  private criadorId: number | null | undefined;
  private readonly contadores: Contadores[] = CADEIRAS.map(contadoresZerados);
  /** Denúncias já feitas nesta sala, "de>alvo": uma por par, para não encher a auditoria. */
  private readonly denuncias = new Set<string>();
  private cadeia: Promise<void> = Promise.resolve();
  /** Servidor desligando (redeploy): ninguém é punido pelas quedas que vêm a seguir. */
  private desligando = false;
  /** Avisado com o cacife efetivo e o pote depois que o início foi gravado. */
  aoCacife: (cacife: number, pote: number) => void = () => {};
  /** A partida terminou com o Elo congelado (mesmo grupo de contas em 24 h). */
  aoEloCongelado: () => void = () => {};

  constructor(
    private readonly s: Servicos | null,
    private readonly info: InfoRegistro,
    private readonly aoErro: (e: unknown) => void = (e) => log.erro('registro_erro', e),
  ) {}

  sentou(j: JogadorSala): void {
    if (this.criadorId === undefined) this.criadorId = this.info.modo === 'ranqueada' ? null : j.usuarioId;
    this.humanos.set(j.cadeira, j);
  }

  /** A conta já está sentada nesta mesa (ex.: outra aba). */
  temUsuario(usuarioId: number): boolean {
    for (const j of this.humanos.values()) if (j.usuarioId === usuarioId) return true;
    return false;
  }

  saiuAntesDoInicio(c: Cadeira): void {
    this.humanos.delete(c);
  }

  acao(a: AcaoJogador, porHumano: boolean): void {
    if (porHumano && this.humanos.has(a.cadeira)) this.contadores[a.cadeira] = contarAcao(this.contadores[a.cadeira], a);
  }

  /**
   * A gravação roda depois (microtarefa): o `sentar` do último humano dispara o início
   * antes de a sala chamar `sentou` para ele.
   *
   * `cadeirasHumanas` (as da Mesa agora): quem saiu depois do fim ou caiu antes da revanche
   * virou bot e sai do registro, para não ser gravado nem pagar o cacife da partida nova.
   */
  iniciou(cadeirasHumanas?: readonly Cadeira[]): void {
    if (cadeirasHumanas) for (const c of CADEIRAS) if (!cadeirasHumanas.includes(c)) this.humanos.delete(c);
    const s = this.s;
    if (!s || this.desligando) return;
    // Revanche na mesma sala: contadores do zero; a partida anterior já foi gravada.
    for (const c of CADEIRAS) this.contadores[c] = contadoresZerados();
    this.encadear(async () => {
      this.partidaId = null;
    });
    this.encadear(async () => {
      if (![...this.humanos.values()].some((j) => j.usuarioId !== null)) return;
      const assentos: AssentoRegistro[] = CADEIRAS.map((c) => {
        const j = this.humanos.get(c);
        return j ? { cadeira: c, usuarioId: j.usuarioId, nome: j.nome, humano: true } : { cadeira: c, usuarioId: null, nome: 'Bot', humano: false };
      });
      const r = await iniciarPartidaComCacife(s.banco, { ...this.info, assentos, criadorId: this.criadorId ?? null }, s.agora());
      this.partidaId = r.id;
      this.aoCacife(r.cacife, r.pote);
    });
  }

  abandonou(c: Cadeira): void {
    const s = this.s;
    const usuarioId = this.humanos.get(c)?.usuarioId ?? null;
    if (!s || usuarioId === null || this.desligando) return;
    this.encadear(async () => {
      if (this.partidaId === null) return;
      await registrarAbandono(s.banco, this.partidaId, usuarioId, { k: s.kElo, agora: s.agora(), bloqueioMs: s.bloqueioAbandonoMs });
    });
  }

  terminou(e: EstadoPartida): void {
    const s = this.s;
    if (!s) return;
    const fim = {
      placar: [e.placar[0], e.placar[1]] as const,
      vencedora: e.vencedor,
      contadores: this.contadores.map((c) => ({ ...c })),
    };
    this.encadear(async () => {
      if (this.partidaId === null) return;
      await terminarPartida(s.banco, this.partidaId, fim, { k: s.kElo, agora: s.agora() });
      if (await partidaComEloCongelado(s.banco, this.partidaId)) this.aoEloCongelado();
    });
  }

  /** A sala foi descartada antes do fim: fecha a partida como abandonada (no-op se já terminou). */
  encerrarAbandonada(): void {
    const s = this.s;
    if (!s) return;
    // No desligamento a culpa é do servidor: o cacife volta para todo mundo.
    const reembolsar = this.desligando;
    this.encadear(async () => {
      if (this.partidaId === null) return;
      await encerrarAbandonada(s.banco, this.partidaId, s.agora(), { reembolsar });
    });
  }

  /**
   * O servidor vai desligar e derrubar todo mundo: a partida em andamento fecha como
   * abandonada (sem Elo para ninguém) e as saídas seguintes não viram abandono (sem Elo
   * nem bloqueio). Abandonos já registrados antes continuam valendo.
   */
  desligar(): void {
    if (this.desligando) return;
    this.desligando = true;
    this.encerrarAbandonada();
  }

  /** Espera as gravações pendentes (testes e desligamento). */
  ocioso(): Promise<void> {
    return this.cadeia;
  }

  /**
   * Denúncia (F6.5): quem tem conta denuncia outro humano da mesa. Vai para a auditoria (aba do admin)
   * com a partida, a cadeira, o nome e um motivo curto. Convidado não denuncia (a trilha precisa de uma conta).
   */
  denunciar(de: Cadeira, alvo: Cadeira, motivoCru: unknown): 'ok' | 'repetida' | 'invalida' | 'sem-conta' {
    const quem = this.humanos.get(de);
    const outro = this.humanos.get(alvo);
    if (!quem || !outro || de === alvo) return 'invalida';
    if (quem.usuarioId === null) return 'sem-conta';
    const chave = `${de}>${alvo}`;
    if (this.denuncias.has(chave)) return 'repetida';
    this.denuncias.add(chave);
    const s = this.s;
    if (!s) return 'ok';
    const adminId = quem.usuarioId;
    const detalhe = { partidaId: this.partidaId, cadeira: alvo, nome: outro.nome, motivo: limparChat(motivoCru).slice(0, 140) };
    this.encadear(() => registrarAuditoria(s.banco, { adminId, acao: 'denuncia', alvoId: outro.usuarioId, detalhe }, s.agora()));
    return 'ok';
  }

  private encadear(fn: () => Promise<void>): void {
    this.cadeia = this.cadeia.then(fn).catch((e) => this.aoErro(e));
  }
}
