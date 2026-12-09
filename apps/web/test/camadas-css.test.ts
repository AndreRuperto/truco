// Banca de 09/12/2026 (r197): o CSS tinha 20 !important e variáveis do :root espalhadas em
// várias folhas. Agora há uma fonte de tokens e três camadas (tokens < app < utilitarios).
// Este teste impede a volta das camadas de sobrescrita.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';
import { describe, expect, test } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const andar = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? andar(join(d, f)) : [join(d, f)]));
const folhas = andar(SRC)
  .filter((f) => f.endsWith('.css'))
  .map((f) => ({ nome: relative(SRC, f).replace(/\\/g, '/'), raiz: postcss.parse(readFileSync(f, 'utf8')) }));

/** Camada de um nó: o @layer mais próximo acima dele. */
function camada(n: postcss.Node): string | null {
  for (let p = n.parent; p; p = p.parent) if (p.type === 'atrule' && (p as postcss.AtRule).name === 'layer') return (p as postcss.AtRule).params;
  return null;
}

describe('camadas do CSS', () => {
  test('a ordem das camadas é declarada no topo de tokens.css', () => {
    const tokens = folhas.find((f) => f.nome === 'tokens.css')!;
    const primeira = tokens.raiz.nodes.find((n) => n.type !== 'comment') as postcss.AtRule;
    expect(primeira.type).toBe('atrule');
    expect(`@${primeira.name} ${primeira.params}`).toBe('@layer tokens, app, utilitarios');
  });

  test('nenhum !important', () => {
    const achados: string[] = [];
    for (const f of folhas) f.raiz.walkDecls((d) => void (d.important && achados.push(`${f.nome}:${d.source?.start?.line} ${d.prop}`)));
    expect(achados).toEqual([]);
  });

  test('toda regra está numa camada', () => {
    const soltas: string[] = [];
    for (const f of folhas)
      f.raiz.walkRules((r) => {
        if (!camada(r)) soltas.push(`${f.nome}:${r.source?.start?.line} ${r.selector}`);
      });
    expect(soltas).toEqual([]);
  });

  test('variáveis do :root só em tokens.css; utilitários só em utilitarios.css', () => {
    const fora: string[] = [];
    for (const f of folhas)
      f.raiz.walkDecls((d) => {
        const r = d.parent as postcss.Rule;
        if (d.prop.startsWith('--') && r.selector?.trim() === ':root' && f.nome !== 'tokens.css') fora.push(`${f.nome}:${d.source?.start?.line} ${d.prop}`);
        if (camada(d) === 'utilitarios' && f.nome !== 'utilitarios.css') fora.push(`${f.nome}: camada utilitarios`);
        if (camada(d) === 'tokens' && f.nome !== 'tokens.css') fora.push(`${f.nome}: camada tokens`);
      });
    expect(fora).toEqual([]);
  });

  test('cor literal só em tokens.css', () => {
    const fora: string[] = [];
    for (const f of folhas) {
      if (f.nome === 'tokens.css') continue;
      f.raiz.walkDecls((d) => {
        for (const h of d.value.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []) fora.push(`${f.nome}:${d.source?.start?.line} ${h}`);
      });
    }
    expect(fora).toEqual([]);
  });

  test('sem as famílias --ui-* e --pol-*', () => {
    const texto = folhas.map((f) => f.raiz.toString()).join('\n');
    expect(texto.match(/--(ui|pol)-[\w-]+/g) ?? []).toEqual([]);
  });
});
