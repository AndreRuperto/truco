import type { Page } from '@playwright/test';

/** Um problema visto na tela. `chave` agrupa o mesmo problema visto várias vezes. */
export interface Violacao {
  tipo:
    | 'rolagem-lateral'
    | 'fora-da-tela'
    | 'inalcancavel'
    | 'sobreposicao'
    | 'botao-coberto'
    | 'alvo-pequeno'
    | 'sem-nome'
    | 'foco-perdido'
    | 'erro-console'
    | 'erro-pagina'
    | 'erro-rede'
    | 'mesa-parada'
    | 'partida-sem-fim';
  chave: string;
  detalhe: string;
  /** Coberto por algo que some sozinho (balão, sinal): só conta se continuar por mais tempo. */
  passageiro?: boolean;
}

/**
 * Mede a tela agora, dentro do navegador. Não decide sozinho: quem chama mede de novo depois de
 * um tempo e só conta o que continuou (carta voando por cima de um botão não é defeito).
 */
export async function medirTela(page: Page): Promise<Violacao[]> {
  return page.evaluate(() => {
    const out: { tipo: string; chave: string; detalhe: string; passageiro?: boolean }[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const nome = (el: Element) => {
      const h = el as HTMLElement;
      const rotulo = (h.getAttribute('aria-label') || h.textContent || h.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      const cls = typeof h.className === 'string' ? h.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      return `${h.tagName.toLowerCase()}${cls ? '.' + cls : ''}${rotulo ? ` "${rotulo}"` : ''}`;
    };
    const visivel = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
      if (el.closest('[aria-hidden="true"], [inert], .so-leitor')) return false;
      return true;
    };
    const caixa = (s: string) => {
      const el = document.querySelector(s);
      return el && visivel(el) ? el.getBoundingClientRect() : null;
    };
    const cruza = (a: DOMRect, b: DOMRect, folga = 1) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > folga && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > folga;

    // 1. Nada de rolagem para o lado.
    if (document.documentElement.scrollWidth > vw + 1)
      out.push({ tipo: 'rolagem-lateral', chave: 'rolagem-lateral', detalhe: `scrollWidth ${document.documentElement.scrollWidth} > ${vw}` });

    const mesa = document.querySelector('.tela-mesa');
    if (!mesa) return out;
    const modal = [...document.querySelectorAll('[aria-modal="true"]')].find(visivel) ?? null;

    // 2. Regiões principais dentro da tela (na horizontal) e alcançáveis (na vertical).
    const regioes: Record<string, string> = {
      placar: '.tela-mesa > .placar',
      menu: '.barra-mesa',
      mao: '[data-testid="minha-mao"] .cartas',
      acoes: '.rodape-mesa .barra-acoes',
    };
    const podeRolar = document.documentElement.scrollHeight > vh + 1;
    for (const [n, s] of Object.entries(regioes)) {
      const r = caixa(s);
      if (!r) continue;
      if (r.left < -1 || r.right > vw + 1) out.push({ tipo: 'fora-da-tela', chave: `fora-da-tela:${n}`, detalhe: `${n} em x ${Math.round(r.left)}..${Math.round(r.right)} (tela ${vw})` });
      if (r.bottom > vh + 1 && !podeRolar) out.push({ tipo: 'inalcancavel', chave: `inalcancavel:${n}`, detalhe: `${n} termina em y ${Math.round(r.bottom)} (tela ${vh}) sem rolagem` });
    }

    // 3. Regiões que não podem se cobrir.
    const pares: [string, string, string, string][] = [
      ['placar', '.tela-mesa > .placar', 'guia', '.guia-ordem'],
      ['placar', '.tela-mesa > .placar', 'mao', '[data-testid="minha-mao"] .cartas'],
      ['placar', '.tela-mesa > .placar', 'acoes', '.rodape-mesa .barra-acoes'],
      ['dica', '.dica-mesa', 'placar', '.tela-mesa > .placar'],
      ['dica', '.dica-mesa', 'mao', '[data-testid="minha-mao"] .cartas'],
      ['dica', '.dica-mesa', 'acoes', '.rodape-mesa .barra-acoes'],
      ['dica', '.dica-mesa', 'ordem', '.guia-ordem > button'],
      ['menu', '.barra-mesa', 'guia', '.guia-ordem'],
    ];
    // Na tela larga o guia vai para a margem: aí ele não pode encostar na mesa.
    if (vw >= 1240) pares.push(['guia', '.guia-ordem', 'mesa', '.mesa-ambiente']);
    for (const [na, sa, nb, sb] of pares) {
      const a = caixa(sa);
      const b = caixa(sb);
      if (a && b && cruza(a, b, 2)) out.push({ tipo: 'sobreposicao', chave: `sobreposicao:${na}×${nb}`, detalhe: `${na} cobre ${nb}` });
    }
    // Cartas da mão contra botões de ação (no desktop eles ficam lado a lado).
    const acoes = [...document.querySelectorAll('.rodape-mesa .acao')].filter(visivel);
    for (const c of [...document.querySelectorAll('[data-testid="minha-mao"] .carta-botao')].filter(visivel))
      for (const a of acoes)
        if (cruza(c.getBoundingClientRect(), a.getBoundingClientRect(), 4))
          out.push({ tipo: 'sobreposicao', chave: `sobreposicao:carta×${nome(a)}`, detalhe: `${nome(c)} cobre ${nome(a)}` });

    // 4. Botões: com nome, de tamanho tocável e sem nada por cima.
    for (const b of document.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [role="button"]')) {
      if (!visivel(b)) continue;
      if (modal && !modal.contains(b)) continue; // um modal aberto cobre o resto de propósito
      const r = b.getBoundingClientRect();
      const n = nome(b);
      const temNome = (b.getAttribute('aria-label') || b.textContent || b.getAttribute('title') || b.getAttribute('aria-labelledby') || '').trim();
      if (!temNome) out.push({ tipo: 'sem-nome', chave: `sem-nome:${n}`, detalhe: `${n} sem nome acessível` });
      // Link no meio de uma frase está fora da regra de alvo mínimo (WCAG 2.5.8, exceção "inline").
      const noTexto = b.tagName === 'A' && [...(b.parentElement?.childNodes ?? [])].some((n) => n !== b && n.nodeType === 3 && n.textContent!.trim().length > 0);
      if (!noTexto && Math.min(r.width, r.height) < 24) out.push({ tipo: 'alvo-pequeno', chave: `alvo-pequeno:${n.split(' "')[0]}`, detalhe: `${n} com ${Math.round(r.width)}×${Math.round(r.height)} px` });
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > vw || cy > vh) continue;
      const topo = document.elementFromPoint(cx, cy);
      if (topo && !b.contains(topo) && !topo.contains(b)) {
        // Por cima só pode estar algo que não pega clique (pointer-events: none).
        // Balão de fala, sinal e anúncio somem sozinhos em alguns segundos: marcados como passageiros.
        const passageiro = !!topo.closest('[class*="balao"], .sinal-flutuante, .anuncio-grande, [role="status"], .provocacao');
        out.push({ tipo: 'botao-coberto', chave: `botao-coberto:${n.split(' "')[0]}`, detalhe: `${n} coberto por ${nome(topo)}`, passageiro });
      }
    }
    return out;
  }) as Promise<Violacao[]>;
}

/** Assinatura do andamento da partida (sem o cronômetro, que muda sozinho a cada segundo). */
export async function assinaturaDoJogo(page: Page): Promise<string> {
  return page.evaluate(() => {
    const t = (s: string) => document.querySelector(s)?.textContent?.trim() ?? '';
    return JSON.stringify([
      t('.tela-mesa > .placar'),
      document.querySelectorAll('[data-testid="minha-mao"] .carta-botao').length,
      document.querySelectorAll('.jogada').length,
      t('[data-testid="anuncio-mesa"]'),
      [...document.querySelectorAll('.tela-mesa button:not([disabled])')].map((b) => b.textContent?.trim()).join('|').slice(0, 300),
      !!document.querySelector('[data-testid="fim-partida"]'),
      location.hash,
    ]);
  });
}
