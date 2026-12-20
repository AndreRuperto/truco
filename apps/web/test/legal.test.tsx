import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { TelaPrivacidade } from '../src/telas/Privacidade';
import { TelaTermos } from '../src/telas/Termos';

describe('páginas legais (F6.4)', () => {
  test('Privacidade: responsável, vigência e o conteúdo mínimo da LGPD', () => {
    render(<TelaPrivacidade />);
    expect(screen.getByRole('heading', { level: 1, name: 'Privacidade' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
    for (const t of ['Quem cuida dos dados', 'O que guardamos', 'Para que usamos', 'Com quem compartilhamos', 'Por quanto tempo', 'Seus direitos', 'Menores de idade']) {
      expect(screen.getByRole('heading', { level: 2, name: t })).toBeInTheDocument();
    }
    const texto = document.body.textContent ?? '';
    for (const termo of ['e-mail', 'apelido', 'foto', 'Google', 'IP', 'cookie', 'Railway', 'Resend', '15 minutos', '30 dias', 'Jogador removido', 'LGPD', 'Denúncias', 'Chat da mesa', 'Sem conta']) {
      expect(texto).toContain(termo);
    }
    expect(screen.getByRole('link', { name: 'Perfil' })).toHaveAttribute('href', '#/perfil?editar');
    // Responsável, vigência e contato preenchidos: nenhum campo entre colchetes.
    expect(texto).toContain('André Ruperto');
    expect(texto).not.toMatch(/\[[^\]]+\]/);
    expect(texto).toContain('andrerupertodev@gmail.com');
    expect(texto).not.toContain('[e-mail de contato]');
    expect(screen.getByRole('link', { name: 'Termos de uso' })).toHaveAttribute('href', '#/termos');
  });

  test('Termos: conduta, banimento, ranking, moedas sem valor em dinheiro e disponibilidade', () => {
    render(<TelaTermos />);
    expect(screen.queryByRole('note')).toBeNull();
    for (const t of ['Conduta na mesa', 'Banimento', 'Ranking', 'Fichas', 'Disponibilidade']) {
      expect(screen.getByRole('heading', { level: 2, name: t })).toBeInTheDocument();
    }
    const texto = document.body.textContent ?? '';
    expect(texto).not.toMatch(/\[[^\]]+\]/);
    expect(texto).toContain('não têm valor em dinheiro');
    expect(texto).toContain('andrerupertodev@gmail.com');
    // O mesmo texto dos termos da loja.
    expect(texto).toContain('Não existe compra com dinheiro no Truco.');
    expect(texto).not.toMatch(/Pila|InfinitePay|apost/i);
    expect(screen.getByRole('link', { name: 'Privacidade' })).toHaveAttribute('href', '#/privacidade');
  });
});
