/**
 * Problemas já conhecidos e registrados (banca, issues): aparecem no relatório como "conhecido",
 * mas não reprovam a execução. Cada linha diz onde o problema está registrado. Quando for
 * corrigido, apague a linha: o relatório avisa se um conhecido não apareceu mais.
 *
 * `chave` é o começo da chave da violação (ver checagens.ts).
 */
export const CONHECIDOS: readonly { chave: string; onde: string }[] = [
  // Banca de 09/12/2026, r204: a etiqueta do nome (que abre o "Provocar") tem 16 px de altura.
  { chave: 'alvo-pequeno:button.assento-nome', onde: 'banca 2026-12-09, recomendação r204 (alvos abaixo de 24 px)' },
];

export function conhecido(chave: string): string | null {
  return CONHECIDOS.find((k) => chave.startsWith(k.chave))?.onde ?? null;
}
