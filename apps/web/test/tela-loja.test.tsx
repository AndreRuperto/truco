import type { CarteiraApi, CatalogoApi } from '@truco/api';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { aparenciaPermitida } from '../src/logica/aparenciaMesa';
import { TelaLoja } from '../src/telas/Loja';

const CATALOGO: CatalogoApi = {
  itens: [
    { id: 'verso-classico', slot: 'verso', nome: 'Clássico', preco: null, visual: { cor: '#7a1a22', linha: '#c9767b', estampa: 'losango' } },
    { id: 'verso-chita', slot: 'verso', nome: 'Chita', preco: { moeda: 'fichas', valor: 1100 }, visual: { cor: '#d9763a', linha: '#2d6a45', estampa: 'chita' } },
    { id: 'verso-cartola', slot: 'verso', nome: 'Cartola de Ouro', preco: { moeda: 'fichas', valor: 6000 }, visual: { cor: '#1c1410', linha: '#e9b02c', estampa: 'cartola' } },
  ],
};
const CARTEIRA: CarteiraApi = { fichas: 1100, inventario: [], equipados: {}, avatar: null, bonus: [], extrato: [] };
const USUARIO = { id: 1, apelido: 'ana', email: 'ana@x.com', google: false, avatar: null, admin: false };

function apiFalsa() {
  return {
    loja: {
      catalogo: vi.fn(),
      eu: vi.fn(),
      comprarItem: vi.fn(async () => undefined),
      equipar: vi.fn(async () => undefined),
    },
  };
}

describe('TelaLoja', () => {
  test('mostra o saldo, estados dos itens e compra com confirmação', async () => {
    const user = userEvent.setup();
    const api = apiFalsa();
    const aoMudar = vi.fn(async () => {});
    render(<TelaLoja aba="verso" api={api} usuario={USUARIO} catalogo={CATALOGO} carteira={CARTEIRA} aoMudar={aoMudar} />);
    expect(screen.getByTestId('saldo-fichas')).toHaveTextContent('1.100');
    expect(screen.queryByTestId('saldo-pila')).toBeNull();
    expect(within(screen.getByTestId('item-verso-classico')).getByText('Em uso')).toBeInTheDocument();
    expect(within(screen.getByTestId('item-verso-cartola')).getByRole('button', { name: 'Faltam Fichas' })).toBeDisabled();
    await user.click(within(screen.getByTestId('item-verso-chita')).getByRole('button', { name: 'Comprar' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Seu saldo fica em 0 Fichas');
    await user.click(screen.getByRole('button', { name: 'Comprar e equipar' }));
    expect(api.loja.comprarItem).toHaveBeenCalledWith('verso-chita');
    expect(api.loja.equipar).toHaveBeenCalledWith('verso', 'verso-chita');
    expect(aoMudar).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Chita é seu');
  });

  test('visitante vê o catálogo, mas não compra', () => {
    render(<TelaLoja aba="verso" api={apiFalsa()} usuario={null} catalogo={CATALOGO} carteira={null} aoMudar={async () => {}} />);
    expect(screen.getByText(/entre na sua conta/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Comprar' })).toBeNull();
  });

  test('sem compra com dinheiro: sem aba de Pila, sem pacotes, sem preço em reais', () => {
    render(<TelaLoja aba="verso" api={apiFalsa()} usuario={USUARIO} catalogo={CATALOGO} carteira={CARTEIRA} aoMudar={async () => {}} />);
    const abas = screen.getByRole('navigation', { name: 'Seções da loja' });
    expect(within(abas).queryByText(/Pila/)).toBeNull();
    expect(screen.queryByText(/R\$/)).toBeNull();
    expect(screen.queryByText(/apost/i)).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Baralho' })).toBeInTheDocument();
  });
});

describe('TelaLoja sem catálogo', () => {
  test('erro ao carregar mostra o motivo e "Tentar de novo"', async () => {
    const user = userEvent.setup();
    const tentar = vi.fn();
    render(<TelaLoja aba="verso" api={apiFalsa()} usuario={null} catalogo={null} carteira={null} aoMudar={async () => {}} erroCatalogo="sem conexão com o servidor" aoTentarDeNovo={tentar} />);
    expect(screen.getByRole('alert')).toHaveTextContent('sem conexão com o servidor');
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(tentar).toHaveBeenCalled();
  });
});

describe('tampos da loja', () => {
  test('mármore e fórmica só com o item; feltro só com conta', () => {
    expect(aparenciaPermitida('marmore', true, [])).toBe('madeira');
    expect(aparenciaPermitida('marmore', true, ['tampo-marmore'])).toBe('marmore');
    expect(aparenciaPermitida('formica', false, ['tampo-formica'])).toBe('madeira');
    expect(aparenciaPermitida('feltro', false)).toBe('madeira');
    expect(aparenciaPermitida('feltro', true)).toBe('feltro');
  });
});
