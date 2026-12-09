import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { ConfirmarSaida } from '../src/componentes/ConfirmarSaida';
import { useFocoNaoSePerde } from '../src/logica/foco';

/** Espera o MutationObserver (microtarefa) do gancho de foco. */
const esperarObservador = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

describe('ConfirmarSaida', () => {
  test('abre com o foco em ficar, prende o Tab, fecha no Esc e devolve o foco', async () => {
    const usuario = userEvent.setup();
    const aoSair = vi.fn();
    function Mesa() {
      const [aberto, setAberto] = useState(false);
      return (
        <main>
          <button type="button" onClick={() => setAberto(true)}>
            Sair
          </button>
          {aberto && <ConfirmarSaida ranqueada={false} aoSair={aoSair} aoCancelar={() => setAberto(false)} />}
        </main>
      );
    }
    render(<Mesa />);
    const abrir = screen.getByRole('button', { name: 'Sair' });
    await usuario.click(abrir);

    const dialogo = screen.getByRole('alertdialog', { name: 'Sair da mesa' });
    expect(dialogo).toHaveAttribute('aria-modal', 'true');
    expect(dialogo).toHaveAccessibleDescription(/bot assume/);
    const ficar = screen.getByRole('button', { name: 'Continuar jogando' });
    expect(ficar).toHaveFocus();

    await usuario.tab();
    expect(screen.getByRole('button', { name: 'Sair da mesa' })).toHaveFocus();
    await usuario.tab({ shift: true });
    expect(ficar).toHaveFocus();
    await usuario.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Sair da mesa' })).toHaveFocus();

    await usuario.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(abrir).toHaveFocus();
    expect(aoSair).not.toHaveBeenCalled();
  });
});

describe('useFocoNaoSePerde', () => {
  function Raiz({ children }: { children: React.ReactNode }) {
    useFocoNaoSePerde();
    return <>{children}</>;
  }

  test('ao trocar de tela, o foco vai para o título da tela nova', async () => {
    const usuario = userEvent.setup();
    function Telas() {
      const [naMesa, setNaMesa] = useState(false);
      return naMesa ? (
        <main key="mesa">
          <h1 tabIndex={-1}>Mesa de truco</h1>
        </main>
      ) : (
        <main key="lobby">
          <h1>Truco</h1>
          <button type="button" onClick={() => setNaMesa(true)}>
            Jogar agora
          </button>
        </main>
      );
    }
    render(
      <Raiz>
        <Telas />
      </Raiz>,
    );
    await usuario.click(screen.getByRole('button', { name: 'Jogar agora' }));
    await esperarObservador();
    expect(screen.getByRole('heading', { name: 'Mesa de truco' })).toHaveFocus();
  });

  test('na mesma tela, quando o botão some, o foco volta para a mão', async () => {
    const usuario = userEvent.setup();
    function Mesa() {
      const [pedido, setPedido] = useState(true);
      return (
        <main>
          <h1 tabIndex={-1}>Mesa de truco</h1>
          <div data-foco-reserva>
            <button type="button" disabled>
              Carta 1
            </button>
            <button type="button">Carta 2</button>
          </div>
          {pedido && (
            <button type="button" onClick={() => setPedido(false)}>
              Aceitar
            </button>
          )}
        </main>
      );
    }
    render(
      <Raiz>
        <Mesa />
      </Raiz>,
    );
    await usuario.click(screen.getByRole('button', { name: 'Aceitar' }));
    await esperarObservador();
    expect(screen.getByRole('button', { name: 'Carta 2' })).toHaveFocus();
  });

  test('não mexe no foco se alguém já cuidou dele', async () => {
    const usuario = userEvent.setup();
    function Mesa() {
      const [aberto, setAberto] = useState(true);
      return (
        <main>
          <h1 tabIndex={-1}>Mesa de truco</h1>
          <button type="button" id="outro">
            Outro
          </button>
          {aberto && (
            <button
              type="button"
              onClick={() => {
                document.getElementById('outro')?.focus();
                setAberto(false);
              }}
            >
              Fechar
            </button>
          )}
        </main>
      );
    }
    render(
      <Raiz>
        <Mesa />
      </Raiz>,
    );
    await usuario.click(screen.getByRole('button', { name: 'Fechar' }));
    await esperarObservador();
    expect(screen.getByRole('button', { name: 'Outro' })).toHaveFocus();
  });
});
