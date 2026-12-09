import type { PreferenciasMesa, UsuarioApi } from '@truco/api';
import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AvisoBonus } from './componentes/AvisoBonus';
import { Cabecalho } from './componentes/Cabecalho';
import { FundoCartas } from './componentes/FundoCartas';
import { Toast } from './componentes/Toast';
import { formInicial, gravarAvatarLocal, lerApelido, lerAvatarLocal, lerPreferenciasLocais, type OpcoesEntrada, opcoesDeEntrada, opcoesDeVitrine } from './logica/lobby';
import { criarMesaAberta, criarMesaPrivada, entrarNaMesa, entrarPorCodigo, lerToken, tentarReconectar } from './rede/conexao';
import { useCarteira, useFila, useLoja, useSessao } from './rede/hooks';
import { api, carteira, loja, lojaFila, sessao } from './rede/instancia';
import { type AvisoBonusDados, avisoDosBonus, itemPorIdDoCatalogo, temFloreios, versoEquipado } from './logica/lojaApp';
import { vista3dLiberada } from './logica/visualizacaoMesa';
import { useFocoNaoSePerde } from './logica/foco';
import { marcarTutorial } from './logica/tutorial';
import { estiloVerso } from './logica/lojaItens';
import { navegar, useRota } from './rede/rota';
import { TelaEntrar } from './telas/Entrar';
import { TelaEntrarPrivada } from './telas/EntrarPrivada';
import { TelaFila } from './telas/Fila';
import { Lobby } from './telas/Lobby';
import { TelaMesa } from './telas/Mesa';
import { SalaEspera } from './telas/SalaEspera';
import { TelaSalas } from './telas/Salas';
import { TelaComoJogar } from './telas/ComoJogar';
import { TelaPrivacidade } from './telas/Privacidade';
import { TelaTermos } from './telas/Termos';
import { avisoDeAtualizacao } from './rede/recarga';

// Telas fora do caminho de quem só quer jogar: o código e o CSS delas (telas/*.css) só descem
// quando a pessoa abre a tela.
const TelaLoja = lazy(() => import('./telas/Loja').then((m) => ({ default: m.TelaLoja })));
const TelaHistorico = lazy(() => import('./telas/Historico').then((m) => ({ default: m.TelaHistorico })));
const TelaPerfil = lazy(() => import('./telas/Perfil').then((m) => ({ default: m.TelaPerfil })));
const TelaRanking = lazy(() => import('./telas/Ranking').then((m) => ({ default: m.TelaRanking })));
const TelaAdmin = lazy(() => import('./telas/Admin').then((m) => ({ default: m.TelaAdmin })));

/** Tela que exige login: espera a sessão; convidado (ou sessão expirada) recebe o link para entrar. */
function PedirLogin({ titulo, pronta }: { titulo: string; pronta: boolean }) {
  return (
    <main className="tela-conta">
      <h1>{titulo}</h1>
      {pronta ? (
        <p>
          Para ver isto, <a href="#/entrar">entre na sua conta</a>.
        </p>
      ) : (
        <p role="status">Carregando…</p>
      )}
    </main>
  );
}

/** Como o jogador entrou na última mesa, para "Jogar de novo" repetir (vale até recarregar a página). */
let ultimaEntrada: { tipo: 'mesa' | 'aberta' | 'privada'; opcoes: OpcoesEntrada } | null = null;

function jogarDeNovo(): void {
  const modo = loja.getSnapshot().msg?.modo;
  const entrada = ultimaEntrada;
  // `sair` larga o estado local na hora; não precisa esperar o servidor fechar a sala antiga.
  void loja.sair();
  if (modo === 'ranqueada') {
    navegar({ tela: 'fila' });
    void lojaFila.reentrar();
  } else if (entrada?.tipo === 'privada') void criarMesaPrivada(loja, entrada.opcoes);
  else if (entrada?.tipo === 'aberta') void criarMesaAberta(loja, entrada.opcoes);
  else if (entrada) void entrarNaMesa(loja, entrada.opcoes);
}

function podeJogarDeNovo(modo: string | undefined): boolean {
  return modo === 'ranqueada' ? lojaFila.getSnapshot().opcoes !== null : ultimaEntrada !== null;
}

export function App() {
  const snap = useLoja(loja);
  const ses = useSessao(sessao);
  const rota = useRota();
  const fila = useFila(lojaFila);
  useFocoNaoSePerde();
  // Partida guiada: vale da entrada pelo "Tutorial" até sair da mesa (ou pular/terminar).
  const [emTutorial, setEmTutorial] = useState(false);
  useEffect(() => {
    if (snap.status === 'fora') setEmTutorial(false);
  }, [snap.status]);
  const treinador = emTutorial
    ? {
        aoPular: () => {
          marcarTutorial('pulado');
          setEmTutorial(false);
        },
        aoTerminar: () => {
          marcarTutorial('feito');
          setEmTutorial(false);
        },
      }
    : undefined;
  const cart = useCarteira(carteira);
  const [avisoBonus, setAvisoBonus] = useState<AvisoBonusDados | null>(null);
  // Regras da tela inicial guardadas na conta: undefined = sem conta ou carregando.
  const [prefsConta, setPrefsConta] = useState<PreferenciasMesa | null | undefined>(undefined);
  const idUsuario = ses.usuario?.id;
  // Carteira da conta: ao entrar (aplica os bônus do dia no servidor) e ao voltar de uma partida.
  useEffect(() => {
    if (idUsuario === undefined) {
      carteira.limpar();
      return;
    }
    void carteira.carregar().then((c) => {
      const t = c ? avisoDosBonus(c.bonus) : null;
      if (t) setAvisoBonus(t);
    });
  }, [idUsuario, snap.status === 'fora']);
  // O catálogo diz as cores e a estampa de cada item: carrega na loja e quando há baralho equipado (fundo de cartas).
  const idVerso = cart.carteira?.equipados.verso;
  useEffect(() => {
    if (rota.tela === 'loja' || rota.tela === 'perfil' || idVerso) void carteira.carregarCatalogo();
  }, [rota.tela, idVerso]);
  // Depois de comprar/equipar (loja e perfil): relê a carteira e, se o avatar mudou, a sessão.
  const recarregarConta = async () => {
    await carteira.carregar();
    const eu = await api.eu().catch(() => null);
    if (eu?.usuario) sessao.definirUsuario(eu.usuario);
  };
  const versoFundo = estiloVerso(versoEquipado(cart.catalogo, idVerso));
  // O aviso do bônus vale para a tela em que apareceu: ao trocar de tela ele some.
  const telaDoAviso = useRef<string | null>(null);
  useEffect(() => {
    if (avisoBonus && telaDoAviso.current === null) telaDoAviso.current = rota.tela;
    else if (telaDoAviso.current !== null && telaDoAviso.current !== rota.tela) {
      telaDoAviso.current = null;
      setAvisoBonus(null);
    }
  }, [rota.tela, avisoBonus]);
  useEffect(() => {
    setPrefsConta(undefined);
    if (idUsuario === undefined) return;
    let vivo = true;
    api
      .preferencias()
      .then((r) => vivo && setPrefsConta(r.preferencias))
      .catch(() => vivo && setPrefsConta(null));
    return () => {
      vivo = false;
    };
  }, [idUsuario]);
  const salvarPrefs = useCallback((p: PreferenciasMesa) => {
    // Falhar ao salvar não atrapalha o jogo: o aparelho já guardou uma cópia.
    api.salvarPreferencias(p).catch(() => {});
  }, []);
  const nomePadrao = () => ses.usuario?.apelido ?? (lerApelido() || 'Jogador');
  // Foto: com conta, a da conta (o servidor usa essa); sem conta, a escolhida e guardada no aparelho.
  const [avatarLocal, setAvatarLocal] = useState<string | null>(lerAvatarLocal);
  const avatar = ses.usuario ? (ses.usuario.avatar ?? null) : avatarLocal;
  const trocarAvatar = async (v: string | null) => {
    if (ses.usuario) {
      sessao.definirUsuario((await api.trocarAvatar(v)).usuario);
      return;
    }
    gravarAvatarLocal(v);
    setAvatarLocal(v);
  };
  const comFoto = (o: OpcoesEntrada): OpcoesEntrada => ({ ...o, avatar: ses.usuario ? null : avatarLocal });

  useEffect(() => {
    void tentarReconectar(loja);
    void sessao.carregar();
    // A página veio de uma recarga por deploy (pedaço de código antigo sumiu): conta o porquê.
    const aviso = avisoDeAtualizacao();
    if (aviso) loja.avisar(aviso);
  }, []);

  useEffect(() => {
    if (snap.status !== 'reconectando') return;
    const tentar = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && lerToken()) {
        void tentarReconectar(loja);
      }
    };
    // O Android pode congelar timers em segundo plano; visibilitychange
    // garante uma tentativa imediata quando o jogador retorna à aba.
    document.addEventListener('visibilitychange', tentar);
    window.addEventListener('online', tentar);
    const intervalo = window.setInterval(tentar, 5000);
    tentar();
    return () => {
      document.removeEventListener('visibilitychange', tentar);
      window.removeEventListener('online', tentar);
      window.clearInterval(intervalo);
    };
  }, [snap.status]);

  const aoEntrar = useCallback((u: UsuarioApi) => {
    sessao.definirUsuario(u);
    // substitui #/entrar: "voltar" depois de entrar não reabre a tela de login
    navegar({ tela: 'inicio' }, { substituir: true });
  }, []);

  let tela;
  // Queda de conexão com uma partida já na tela: a mesa fica, esmaecida e sem comandos, com o
  // último estado visto (sem cronômetro, que já não vale), até o estado novo chegar.
  const anterior = snap.estadoAnterior?.visao ? snap.estadoAnterior : null;
  const mesaCaida = !!anterior && !snap.msg && snap.status !== 'fora';
  if (mesaCaida)
    tela = (
      <TelaMesa
        temConta={!!ses.usuario}
        inventario={cart.carteira?.inventario}
        floreios={temFloreios(ses.usuario, cart.carteira)}
        vista3d={vista3dLiberada(ses.usuario)}
        snap={{ ...snap, msg: { ...anterior, prazo: null } }}
        acoes={loja}
        desatualizada
      />
    );
  else if (snap.status === 'conectando') tela = <p className="aviso-centro">Conectando…</p>;
  else if (snap.status === 'reconectando') tela = (
    <main className="aviso-centro" role="status">
      <p>Recuperando sua mesa e sua cadeira…</p>
      <p>Ao voltar para esta aba, a conexão será tentada automaticamente.</p>
      <button type="button" onClick={() => void tentarReconectar(loja)}>Tentar novamente</button>
      <button type="button" onClick={() => loja.desistirReconexao()}>Voltar ao início</button>
    </main>
  );
  else if (snap.status !== 'fora') {
    if (!snap.msg) tela = <p className="aviso-centro">Entrando na mesa…</p>;
    else if (!snap.msg.visao)
      tela = (
        <SalaEspera
          msg={snap.msg}
          aoIniciar={loja.iniciar}
          aoSair={() => void loja.sair()}
          salaId={snap.salaId}
          chat={snap.chat}
          aoChat={loja.enviarChat}
          floreios={temFloreios(ses.usuario, cart.carteira)}
        />
      );
    else
      tela = (
        <TelaMesa
          temConta={!!ses.usuario}
          inventario={cart.carteira?.inventario}
          floreios={temFloreios(ses.usuario, cart.carteira)}
          vista3d={vista3dLiberada(ses.usuario)}
          tutorial={treinador}
          snap={snap}
          acoes={loja}
          aoChat={loja.enviarChat}
          aoJogarDeNovo={podeJogarDeNovo(snap.msg.modo) ? jogarDeNovo : undefined}
        />
      );
  } else {
    let conteudo;
    switch (rota.tela) {
      case 'entrar':
        conteudo = <TelaEntrar token={rota.token} config={ses.config} api={api} aoEntrar={aoEntrar} />;
        break;
      case 'perfil':
        conteudo =
          rota.id === null && !ses.usuario ? (
            <PedirLogin titulo="Perfil" pronta={ses.pronta} />
          ) : (
            <TelaPerfil
              key={rota.id ?? 'eu'}
              id={rota.id}
              editar={rota.editar === true}
              aba={rota.aba}
              // Aba na URL (dá para voltar e compartilhar); a de abertura fica de fora: #/perfil e #/perfil/3.
              aoTrocarAba={(aba, opcoes) =>
                navegar({ tela: 'perfil', id: rota.id, ...(aba === (rota.id === null ? 'conta' : 'pontos') ? {} : { aba }) }, opcoes)
              }
              api={api}
              usuario={ses.usuario}
              googleClientId={ses.config.google}
              aoTrocarApelido={(u) => sessao.definirUsuario(u)}
              visual={ses.usuario ? { catalogo: cart.catalogo, carteira: cart.carteira, api, aoMudar: recarregarConta } : undefined}
              aoExcluir={() => {
                sessao.definirUsuario(null);
                navegar({ tela: 'inicio' });
              }}
            />
          );
        break;
      case 'historico':
        conteudo = ses.usuario ? <TelaHistorico api={api} /> : <PedirLogin titulo="Histórico" pronta={ses.pronta} />;
        break;
      case 'ranking':
        conteudo = <TelaRanking variante={rota.variante} api={api} />;
        break;
      case 'salas':
        conteudo = (
          <TelaSalas
            api={api}
            aoEntrar={(id) => void entrarPorCodigo(loja, id, { nome: nomePadrao(), avatar: ses.usuario ? null : avatarLocal })}
            aoJogarComBots={() => {
              // As regras de sempre (conta > aparelho > padrão), só eu contra 3 bots.
              const f = { ...formInicial(nomePadrao(), prefsConta ?? lerPreferenciasLocais()), humanos: 1 };
              const o = comFoto(opcoesDeEntrada(f));
              ultimaEntrada = { tipo: 'mesa', opcoes: o };
              void entrarNaMesa(loja, o);
            }}
            aoCriarMesa={(tipo, acesso) => {
              const o = comFoto(opcoesDeVitrine(tipo, acesso, nomePadrao(), prefsConta ?? lerPreferenciasLocais()));
              ultimaEntrada = { tipo: acesso === 'privada' ? 'privada' : 'aberta', opcoes: o };
              if (acesso === 'privada') void criarMesaPrivada(loja, o);
              else void criarMesaAberta(loja, o);
            }}
            aoRanqueada={() => navegar(ses.usuario ? { tela: 'fila' } : { tela: 'entrar', token: null })}
          />
        );
        break;
      case 'privada':
        conteudo = (
          <TelaEntrarPrivada
            key={rota.codigo}
            codigo={rota.codigo}
            nomeInicial={ses.usuario?.apelido ?? lerApelido()}
            avatar={avatar}
            aoTrocarAvatar={trocarAvatar}
            aoEntrar={(nome) => {
              // ao sair da mesa volta ao início, não à tela do convite
              navegar({ tela: 'inicio' });
              void entrarPorCodigo(loja, rota.codigo, { nome, avatar: ses.usuario ? null : avatarLocal });
            }}
          />
        );
        break;
      case 'manual':
        conteudo = <TelaComoJogar />;
        break;
      case 'privacidade':
        conteudo = <TelaPrivacidade />;
        break;
      case 'termos':
        conteudo = <TelaTermos />;
        break;
      case 'loja':
        conteudo = (
          <TelaLoja
            aba={rota.aba}
            api={api}
            usuario={ses.usuario}
            catalogo={cart.catalogo}
            carteira={cart.carteira}
            erroCatalogo={cart.catalogo ? null : cart.erro}
            aoTentarDeNovo={() => void carteira.carregarCatalogo()}
            aoMudar={recarregarConta}
          />
        );
        break;
      case 'admin':
        conteudo = ses.usuario ? <TelaAdmin aba={rota.aba} api={api} /> : <PedirLogin titulo="Admin" pronta={ses.pronta} />;
        break;
      case 'fila':
        conteudo =
          ses.pronta && !ses.usuario ? (
            <main className="tela-conta">
              <h1>Ranqueada</h1>
              <p>
                Para jogar ranqueada, <a href="#/entrar">entre na sua conta</a>.
              </p>
            </main>
          ) : (
            <TelaFila estado={fila} aoEntrar={(o) => void lojaFila.entrar(o)} aoCancelar={() => void lojaFila.cancelar()} />
          );
        break;
      default:
        conteudo = (
          <Lobby
            verso={versoFundo}
            aoJogar={(cru) => {
              const o = comFoto(cru);
              ultimaEntrada = { tipo: 'mesa', opcoes: o };
              void entrarNaMesa(loja, o);
            }}
            aoTutorial={(cru) => {
              const o = comFoto(cru);
              ultimaEntrada = { tipo: 'mesa', opcoes: o };
              setEmTutorial(true);
              void entrarNaMesa(loja, o);
            }}
            aoCriarPrivada={(cru) => {
              const o = comFoto(cru);
              ultimaEntrada = { tipo: 'privada', opcoes: o };
              void criarMesaPrivada(loja, o);
            }}
            avatar={avatar}
            aoTrocarAvatar={trocarAvatar}
            apelidoConta={ses.usuario?.apelido}
            aoRanqueada={() => navegar(ses.usuario ? { tela: 'fila' } : { tela: 'entrar', token: null })}
            preferenciasConta={ses.usuario ? prefsConta : undefined}
            aoSalvarNaConta={ses.usuario ? salvarPrefs : undefined}
          />
        );
    }
    tela = (
      <>
        {/* O aviso do bônus fica por cima da página, pendurado no saldo: não empurra o conteúdo. */}
        <div className="topo-pagina">
          <Cabecalho
            pronta={ses.pronta}
            usuario={ses.usuario}
            atual={rota.tela === 'perfil' && rota.id !== null ? undefined : rota.tela}
            saldos={cart.carteira}
            moldura={itemPorIdDoCatalogo(cart.catalogo, cart.carteira?.equipados.moldura)}
            aoSair={() => {
              navegar({ tela: 'inicio' });
              void sessao.sair();
            }}
          />
          {avisoBonus && snap.status === 'fora' && <AvisoBonus aviso={avisoBonus} aoFechar={() => setAvisoBonus(null)} />}
        </div>
        {/* A tela inicial tem o fundo de cartas inteiro (com mouse); as outras, a versão discreta. */}
        {rota.tela !== 'inicio' && <FundoCartas discreto verso={versoFundo} />}
        {/* trocar de conta remonta a tela: nada do usuário anterior sobrevive em estado local */}
        <Fragment key={ses.usuario?.id ?? 'anon'}>
          <Suspense fallback={<p className="aviso-centro" role="status">Carregando…</p>}>{conteudo}</Suspense>
        </Fragment>
      </>
    );
  }

  return (
    <>
      {mesaCaida ? (
        <div className="faixa-aviso faixa-reconexao" role="status">
          <p>
            <strong>Conexão caiu — reconectando…</strong>
            <span>Sua cadeira fica guardada por até 5 minutos enquanto a conexão volta.</span>
          </p>
          {snap.status === 'reconectando' && (
            <div className="faixa-reconexao-botoes">
              <button type="button" onClick={() => void tentarReconectar(loja)}>
                Tentar agora
              </button>
              <button type="button" className="botao-discreto" onClick={() => loja.desistirReconexao()}>
                Voltar ao início
              </button>
            </div>
          )}
        </div>
      ) : (
        snap.status === 'reconectando' && (
          <div className="faixa-aviso" role="status">
            Conexão caiu — reconectando…
          </div>
        )
      )}
      {tela}
      {snap.erro && <Toast key={snap.erro.id} erro={snap.erro} aoFechar={loja.limparErro} />}

    </>
  );
}
