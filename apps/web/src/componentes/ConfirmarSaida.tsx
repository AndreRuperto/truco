import { type KeyboardEvent, useEffect, useId, useRef } from 'react';

interface Props {
  ranqueada: boolean;
  aoSair: () => void;
  aoCancelar: () => void;
  /** Texto do botão que desiste de sair. */
  textoFicar?: string;
}

/**
 * Confirmação de saída da mesa; na ranqueada avisa que conta como abandono.
 * Abre com o foco em "ficar" (a opção que não perde nada), fecha no Esc, prende o Tab nos dois
 * botões e devolve o foco a quem abriu.
 */
export function ConfirmarSaida({ ranqueada, aoSair, aoCancelar, textoFicar = 'Continuar jogando' }: Props) {
  const caixa = useRef<HTMLDivElement>(null);
  const ficar = useRef<HTMLButtonElement>(null);
  const idTexto = useId();
  const cancelar = useRef(aoCancelar);
  cancelar.current = aoCancelar;

  useEffect(() => {
    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ficar.current?.focus();
    const tecla = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelar.current();
      }
    };
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      if (anterior?.isConnected) anterior.focus();
    };
  }, []);

  const prenderTab = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !caixa.current) return;
    const botoes = [...caixa.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    if (botoes.length === 0) return;
    const primeiro = botoes[0];
    const ultimo = botoes[botoes.length - 1];
    if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  };

  return (
    <div ref={caixa} className="confirmar-saida" role="alertdialog" aria-modal="true" aria-label="Sair da mesa" aria-describedby={idTexto} onKeyDown={prenderTab}>
      <p id={idTexto}>{ranqueada ? 'Sair agora conta como derrota e bloqueia a fila ranqueada por 5 minutos.' : 'Um bot assume o seu lugar até o fim da partida.'}</p>
      <button type="button" className="botao-principal" onClick={aoSair}>
        Sair da mesa
      </button>
      <button ref={ficar} type="button" onClick={aoCancelar}>
        {textoFicar}
      </button>
    </div>
  );
}
