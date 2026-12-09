import { useEffect } from 'react';

/** Botão habilitado que dá para focar dentro de um contêiner. */
const BOTAO_LIVRE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])';

/** Para onde o foco vai quando o elemento focado sai da tela. */
export function destinoDoFoco(telaNova: boolean): HTMLElement | null {
  const principal = document.querySelector<HTMLElement>('main');
  if (!principal) return null;
  if (!telaNova) {
    // Mesma tela (sumiram os botões do truco, a carta foi jogada): volta para perto da mão.
    const reserva = principal.querySelector<HTMLElement>('[data-foco-reserva]');
    if (reserva) return reserva.querySelector<HTMLElement>(BOTAO_LIVRE) ?? reserva;
  }
  // Tela nova (entrar ou sair da mesa): o título, para o leitor de tela dizer onde a pessoa está.
  return principal.querySelector<HTMLElement>('h1') ?? principal;
}

function focar(el: HTMLElement): void {
  if (!el.matches(BOTAO_LIVRE) && !el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

/**
 * O foco não cai no `body` quando o elemento focado some (o botão "Jogar agora" ao entrar na
 * mesa, "Sair" ao sair, "Aceitar" quando o pedido acaba). Só age se o foco ficou sem dono:
 * quem devolve o foco por conta própria (um diálogo que fecha) continua mandando.
 */
export function useFocoNaoSePerde(): void {
  useEffect(() => {
    let ultimo: HTMLElement | null = null;
    let telaDoUltimo: HTMLElement | null = null;
    const aoFocar = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLElement)) return;
      ultimo = e.target;
      telaDoUltimo = e.target.closest('main');
    };
    const conferir = () => {
      if (!ultimo || ultimo.isConnected) return;
      const ativo = document.activeElement;
      if (ativo && ativo !== document.body) return;
      // Entre uma tela e outra ("Conectando…") ainda não há destino: espera a próxima mudança.
      const destino = destinoDoFoco(!telaDoUltimo?.isConnected);
      if (!destino) return;
      ultimo = null;
      focar(destino);
    };
    const observador = new MutationObserver(conferir);
    observador.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', aoFocar);
    return () => {
      observador.disconnect();
      document.removeEventListener('focusin', aoFocar);
    };
  }, []);
}
