import type { CarteiraApi, CatalogoApi, ItemLoja, UsuarioApi } from '@truco/api';
import { useEffect, useState } from 'react';
import { IconeMoeda } from '../componentes/IconeMoeda';
import { PreviaItem } from '../componentes/PreviaItem';
import { equiparNaConta } from '../logica/equipar';
import { estadoDoItem, formatarSaldo, MOTIVO_LANCAMENTO, NOME_MOEDA, rotuloPreco } from '../logica/lojaItens';
import { ABAS_LOJA, type AbaLoja, hrefDe } from '../logica/rotas';
import type { Api } from '../rede/api';

export const NOME_ABA: Record<AbaLoja, string> = {
  verso: 'Baralho',
  roupa: 'Roupa',
  moldura: 'Moldura',
  avatar: 'Avatar',
  tampo: 'Mesa',
  habilidade: 'Habilidades',
};

interface Props {
  aba: AbaLoja;
  api: Pick<Api, 'loja'>;
  usuario: UsuarioApi | null;
  catalogo: CatalogoApi | null;
  carteira: CarteiraApi | null;
  /** Depois de comprar/equipar: a App relê a carteira (e a sessão, se o avatar mudou). */
  aoMudar: () => Promise<void>;
  /** O catálogo não carregou: mensagem e como tentar de novo. */
  erroCatalogo?: string | null;
  aoTentarDeNovo?: () => void;
}

export function TelaLoja({ aba: abaPedida, api, usuario, catalogo, carteira, aoMudar, erroCatalogo = null, aoTentarDeNovo }: Props) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [confirmar, setConfirmar] = useState<ItemLoja | null>(null);
  // Aba fora da lista (ex.: o antigo "pila") vira a primeira, como na rota.
  const aba: AbaLoja = ABAS_LOJA.includes(abaPedida) ? abaPedida : 'verso';
  useEffect(() => setAviso(null), [aba]);

  const itens = catalogo?.itens ?? [];
  const executar = async (chave: string, fn: () => Promise<unknown>, ok: string) => {
    setOcupado(chave);
    setAviso(null);
    try {
      await fn();
      await aoMudar();
      setAviso({ tipo: 'ok', texto: ok });
    } catch (e) {
      setAviso({ tipo: 'erro', texto: e instanceof Error ? e.message : String(e) });
    } finally {
      setOcupado(null);
    }
  };
  const equiparItem = (item: ItemLoja) =>
    executar(
      item.id,
      () => equiparNaConta(api, item),
      `${item.nome} equipado.`,
    );
  const comprar = (item: ItemLoja) =>
    executar(
      item.id,
      async () => {
        await api.loja.comprarItem(item.id);
        await equiparNaConta(api, item);
      },
      `${item.nome} é seu e já está equipado.`,
    );
  return (
    <main className="tela-conta tela-loja">
      <h1>Loja do boteco</h1>
      <p className="loja-intro">
        Itens só de visual: não mudam o jogo. Tudo se compra com <strong>Fichas</strong>, que se ganham jogando e valem nas
        mesas com cacife. Fichas não se compram e não viram dinheiro.
      </p>
      {usuario && carteira ? (
        <dl className="loja-saldos" aria-label="Seus saldos">
          <div className="saldo saldo-fichas">
            <dt>
              <IconeMoeda moeda="fichas" />
              Fichas
            </dt>
            <dd data-testid="saldo-fichas">{formatarSaldo(carteira.fichas)}</dd>
          </div>
        </dl>
      ) : (
        !usuario && (
          <p className="loja-entrar">
            Para comprar e equipar, <a href="#/entrar">entre na sua conta</a>.
          </p>
        )
      )}

      <nav className="loja-abas" aria-label="Seções da loja">
        {ABAS_LOJA.map((a) => (
          <a key={a} href={hrefDe({ tela: 'loja', aba: a })} aria-current={a === aba ? 'page' : undefined}>
            {NOME_ABA[a]}
          </a>
        ))}
      </nav>

      {aviso && (
        <p className={`loja-aviso loja-aviso-${aviso.tipo}`} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}

      {!catalogo ? (
        erroCatalogo ? (
          <div className="loja-aviso loja-aviso-erro" role="alert">
            <p>Não deu para abrir a loja agora ({erroCatalogo}).</p>
            {aoTentarDeNovo && (
              <button type="button" onClick={aoTentarDeNovo}>
                Tentar de novo
              </button>
            )}
          </div>
        ) : (
          <p role="status">Carregando a loja…</p>
        )
      ) : (
        <section aria-labelledby="titulo-itens">
          <h2 id="titulo-itens">{NOME_ABA[aba]}</h2>
          <ul className="loja-grade">
            {itens
              .filter((i) => i.slot === aba)
              .map((item) => {
                const estado = usuario ? estadoDoItem(item, carteira, itens) : null;
                return (
                  <li key={item.id} className="loja-cartao" data-estado={estado ?? 'visitante'} data-testid={`item-${item.id}`}>
                    <PreviaItem item={item} usuario={usuario} />
                    <h3>{item.nome}</h3>
                    <p className={`loja-preco${item.preco ? ` preco-${item.preco.moeda}` : ''}`}>{rotuloPreco(item)}</p>
                    {estado === 'equipado' ? (
                      <span className="loja-equipado">Em uso</span>
                    ) : estado === 'equipar' ? (
                      <button type="button" disabled={ocupado !== null} onClick={() => void equiparItem(item)}>
                        Equipar
                      </button>
                    ) : estado === 'comprar' ? (
                      <button type="button" className="botao-principal" disabled={ocupado !== null} onClick={() => setConfirmar(item)}>
                        Comprar
                      </button>
                    ) : estado === 'sem-saldo' ? (
                      <button type="button" disabled title="Faltam Fichas">
                        Faltam Fichas
                      </button>
                    ) : null}
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      {confirmar && carteira && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="titulo-confirmar-compra">
          <div className="overlay-caixa loja-confirmar">
            <h2 id="titulo-confirmar-compra">Comprar {confirmar.nome}?</h2>
            <p>
              Custa <strong>{rotuloPreco(confirmar)}</strong>. Seu saldo fica em{' '}
              {formatarSaldo(carteira.fichas - confirmar.preco!.valor)} Fichas.
            </p>
            <div className="loja-confirmar-botoes">
              <button
                type="button"
                className="botao-principal"
                autoFocus
                onClick={() => {
                  const item = confirmar;
                  setConfirmar(null);
                  void comprar(item);
                }}
              >
                Comprar e equipar
              </button>
              <button type="button" className="botao-discreto" onClick={() => setConfirmar(null)}>
                Agora não
              </button>
            </div>
          </div>
        </div>
      )}

      {carteira && carteira.extrato.length > 0 && (
        <details className="loja-extrato">
          <summary>Extrato</summary>
          <ul>
            {carteira.extrato.map((l) => (
              <li key={l.id}>
                <span>{MOTIVO_LANCAMENTO[l.motivo] ?? l.motivo}</span>
                <span className={l.delta > 0 ? 'credito' : 'debito'}>
                  {l.delta > 0 ? '+' : '−'}
                  {formatarSaldo(Math.abs(l.delta))} {NOME_MOEDA[l.moeda]}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}

/** Regras das Fichas e dos itens: aparecem nos Termos de uso (F6.4). */
export function ItensTermosLoja() {
  return (
    <>
      <li>Fichas são do jogo e não têm valor fora dele: não se compram, não se sacam, não viram dinheiro e não passam para outro jogador.</li>
      <li>Fichas se ganham jogando (boas-vindas, bônus do dia e prêmios das mesas com cacife) e compram itens da loja.</li>
      <li>Os itens são só de visual e não dão vantagem na partida.</li>
      <li>Conta suspensa por violar as regras perde o acesso aos saldos.</li>
    </>
  );
}
