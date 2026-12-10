import { devices, expect, test, type Page } from '@playwright/test';

/**
 * Banca de 09/12/2026 (P1): na tela larga o guia "Ordem" cobria o placar "Nós", e o foco caía
 * no body ao entrar e sair da mesa; o diálogo de saída não recebia foco nem fechava no Esc.
 */
test.use({ ...devices['Desktop Chrome'] });

async function entrarNaMesa(page: Page, apelido: string) {
  await page.goto('/');
  await page.getByLabel('Apelido').fill(apelido);
  await page.getByRole('button', { name: 'Jogar agora', exact: true }).press('Enter');
  await expect(page.locator('.tela-mesa')).toBeVisible({ timeout: 15_000 });
}

for (const [largura, altura] of [[1280, 800], [1440, 900], [1240, 768]] as const) {
  test('guia da ordem aberto não cobre placar nem mesa - ' + largura + 'x' + altura, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: altura });
    await entrarNaMesa(page, 'QA Guia');
    // Aberto de cara na tela larga (sem escolha gravada).
    await expect(page.locator('.guia-ordem-painel')).toBeVisible();
    const colisoes = await page.evaluate(() => {
      const g = document.querySelector('.guia-ordem')!.getBoundingClientRect();
      const alvos: Record<string, DOMRect | undefined> = {
        placar: document.querySelector('.tela-mesa > .placar')?.getBoundingClientRect(),
        mesa: document.querySelector('.mesa-ambiente')?.getBoundingClientRect(),
        menu: document.querySelector('.barra-mesa')?.getBoundingClientRect(),
      };
      return Object.entries(alvos)
        .filter(([, r]) => r && r.width > 0)
        .filter(([, r]) => Math.min(g.bottom, r!.bottom) - Math.max(g.top, r!.top) > 1 && Math.min(g.right, r!.right) - Math.max(g.left, r!.left) > 1)
        .map(([nome]) => nome);
    });
    expect(colisoes, 'o guia encobre').toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(largura);
  });
}

test('foco não se perde ao entrar, no diálogo de saída e ao sair', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrarNaMesa(page, 'QA Foco');
  // Entrou: o foco está no título da mesa, não no body.
  await expect(page.getByRole('heading', { name: 'Mesa de truco', level: 1 })).toBeFocused();

  const sair = page.getByRole('button', { name: 'Sair', exact: true });
  await sair.focus();
  await page.keyboard.press('Enter');
  const dialogo = page.getByRole('alertdialog', { name: 'Sair da mesa' });
  await expect(dialogo).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByRole('button', { name: 'Continuar jogando' })).toBeFocused();
  // O Tab fica preso nos dois botões.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Sair da mesa' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Continuar jogando' })).toBeFocused();
  // Esc fecha e devolve o foco ao botão que abriu.
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeHidden();
  await expect(sair).toBeFocused();

  // Saiu: o foco vai para o título do início.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Sair da mesa' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Truco', exact: true, level: 1 })).toBeFocused({ timeout: 15_000 });
});
