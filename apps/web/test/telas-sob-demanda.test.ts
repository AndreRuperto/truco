import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

// Loja, perfil, histórico, admin e ranking descem só quando a pessoa abre a tela (React.lazy no App),
// junto com o CSS delas (src/telas/*.css). Um import direto de qualquer arquivo puxa a tela, e o CSS,
// de volta para o pacote inicial: foi o que os Termos faziam com a Loja.
const SOB_DEMANDA = ['Loja', 'Perfil', 'Historico', 'Admin', 'Ranking'];
const raiz = join(__dirname, '..', 'src');
const andar = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? andar(join(d, f)) : [join(d, f)]));
const fontes = andar(raiz).filter((f) => /\.tsx?$/.test(f));

describe('telas carregadas sob demanda', () => {
  test('nenhum arquivo importa essas telas diretamente', () => {
    const diretos: string[] = [];
    for (const f of fontes) {
      const s = readFileSync(f, 'utf8');
      for (const t of SOB_DEMANDA) if (new RegExp(`from '[./]*(telas/)?${t}'`).test(s)) diretos.push(`${f.slice(raiz.length + 1)} → ${t}`);
    }
    expect(diretos).toEqual([]);
  });

  test('o App carrega cada uma com import()', () => {
    const app = readFileSync(join(raiz, 'App.tsx'), 'utf8');
    for (const t of SOB_DEMANDA) expect(app).toContain(`import('./telas/${t}')`);
  });

  test('o CSS de cada tela é importado só por ela', () => {
    const css = readdirSync(join(raiz, 'telas')).filter((f) => f.endsWith('.css'));
    for (const c of css) {
      const quem = fontes.filter((f) => readFileSync(f, 'utf8').includes(`'./${c}'`)).map((f) => f.split(/[\\/]/).pop()!.replace('.tsx', ''));
      expect(quem.length, c).toBeGreaterThan(0);
      for (const q of quem) expect(SOB_DEMANDA, `${c} importado por ${q}`).toContain(q);
    }
  });
});
