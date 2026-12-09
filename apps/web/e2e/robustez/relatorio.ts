import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONHECIDOS } from './conhecidos';

interface Violacao {
  tipo: string;
  chave: string;
  detalhe: string;
  vezes: number;
  conhecido: string | null;
}
interface Registro {
  projeto: string;
  perfil: string;
  semente: number;
  tema: string;
  visualizacao: string;
  regras: Record<string, unknown>;
  terminou: boolean;
  duracaoMs: number;
  passos: number;
  recarregou: number;
  caiuDaRede: number;
  violacoes: Violacao[];
}

/** Junta os registros das partidas num resumo (tabela no terminal, .md e .json em test-results). */
export default class RelatorioRobustez implements Reporter {
  private registros: Registro[] = [];
  private semRegistro: string[] = [];

  onTestEnd(test: TestCase, result: TestResult): void {
    const anexo = result.attachments.find((a) => a.name === 'robustez.json' && a.body);
    if (anexo?.body) this.registros.push(JSON.parse(anexo.body.toString()));
    else this.semRegistro.push(`${test.parent.project()?.name ?? ''} · ${test.title}: ${result.status}${result.error?.message ? ` (${result.error.message.split('\n')[0]})` : ''}`);
  }

  onEnd(_r: FullResult): void {
    const r = this.registros;
    if (r.length === 0 && this.semRegistro.length === 0) return;
    const terminadas = r.filter((x) => x.terminou).length;
    const novas = new Map<string, { v: Violacao; onde: Set<string>; vezes: number }>();
    const conhecidasVistas = new Set<string>();
    for (const x of r)
      for (const v of x.violacoes) {
        if (v.conhecido) {
          conhecidasVistas.add(CONHECIDOS.find((k) => v.chave.startsWith(k.chave))?.chave ?? v.chave);
          continue;
        }
        const n = novas.get(v.chave) ?? { v, onde: new Set(), vezes: 0 };
        n.onde.add(`${x.projeto}/${x.perfil} (semente ${x.semente})`);
        n.vezes += v.vezes;
        novas.set(v.chave, n);
      }
    const minutos = (r.reduce((s, x) => s + x.duracaoMs, 0) / 60_000).toFixed(1);
    const linhas: string[] = [];
    linhas.push(`# Robustez no navegador · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
    linhas.push('');
    linhas.push(`- Partidas: **${r.length}**, ${terminadas} chegaram ao fim; ${minutos} min jogados; ${r.reduce((s, x) => s + x.passos, 0)} jogadas.`);
    linhas.push(`- Recargas de página: ${r.reduce((s, x) => s + x.recarregou, 0)}; quedas de rede: ${r.reduce((s, x) => s + x.caiuDaRede, 0)}.`);
    linhas.push(`- Problemas novos: **${novas.size}**; conhecidos vistos: ${conhecidasVistas.size} de ${CONHECIDOS.length}.`);
    if (this.semRegistro.length) linhas.push(`- Testes sem registro (quebraram antes de jogar): ${this.semRegistro.length}.`);
    linhas.push('');
    linhas.push('| Aparelho | Perfil | Terminou | Min | Jogadas | Novos | Conhecidos | Visual | Tema |');
    linhas.push('|---|---|---|---:|---:|---:|---:|---|---|');
    for (const x of [...r].sort((a, b) => a.projeto.localeCompare(b.projeto) || a.perfil.localeCompare(b.perfil)))
      linhas.push(
        `| ${x.projeto} | ${x.perfil} | ${x.terminou ? 'sim' : '**não**'} | ${(x.duracaoMs / 60_000).toFixed(1)} | ${x.passos} | ${x.violacoes.filter((v) => !v.conhecido).length} | ${x.violacoes.filter((v) => v.conhecido).length} | ${x.visualizacao} | ${x.tema} |`,
      );
    if (novas.size) {
      linhas.push('', '## Problemas novos', '');
      for (const [chave, n] of [...novas].sort((a, b) => b[1].onde.size - a[1].onde.size))
        linhas.push(`- **${chave}**: ${n.v.detalhe}. Visto ${n.vezes}× em ${n.onde.size} partida(s): ${[...n.onde].slice(0, 4).join('; ')}`);
    }
    const sumidos = CONHECIDOS.filter((k) => !conhecidasVistas.has(k.chave));
    if (sumidos.length) {
      linhas.push('', '## Conhecidos que não apareceram (corrigidos? então tire de conhecidos.ts)', '');
      for (const k of sumidos) linhas.push(`- ${k.chave} (${k.onde})`);
    }
    if (this.semRegistro.length) linhas.push('', '## Testes sem registro', '', ...this.semRegistro.map((s) => `- ${s}`));
    const md = linhas.join('\n') + '\n';
    const pasta = join(process.cwd(), 'test-results');
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, 'robustez-resumo.md'), md);
    writeFileSync(join(pasta, 'robustez-resumo.json'), JSON.stringify({ registros: r, semRegistro: this.semRegistro }, null, 2));
    console.log('\n' + md);
  }

  printsToStdio(): boolean {
    return true;
  }
}
