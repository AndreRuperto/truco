import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test } from 'vitest';
import { extrairLink } from '../src/auth/emails';
import { LimiteTaxa } from '../src/auth/limite';
import { type Servicos, servicosDeTeste } from '../src/servicos';
import { type BancoDeTeste, bancoDeTeste } from './banco-helpers';
import { cookieDe, subirApp, tokenDoLink } from './http-helpers';

let b: BancoDeTeste;
let s: Servicos;
let app: Awaited<ReturnType<typeof subirApp>>;

const AGORA = new Date('2026-11-11T15:00:00Z');

beforeAll(async () => {
  b = await bancoDeTeste();
}, 30_000);
beforeEach(async () => {
  await b.limpar();
  s = servicosDeTeste(b.db, { admins: ['chefe@x.com'], agora: () => AGORA });
  app = await subirApp(s, { limiteLinkIp: new LimiteTaxa(100, 60_000), limiteLinkEmail: new LimiteTaxa(100, 60_000) });
});
afterEach(() => app.fechar());
afterAll(() => b.fechar());

async function cookieDeQuem(email: string) {
  await app.pedir('/api/auth/link', { corpo: { email } });
  const link = extrairLink(s.caixaTeste!.enviados.at(-1)!.texto)!;
  return cookieDe((await app.pedir('/api/auth/link/confirmar', { corpo: { token: tokenDoLink(link) } })).setCookie);
}

describe('admin tem todos os itens (pedido do André)', () => {
  test('admin vê todos os itens pagos no inventário e equipa qualquer um, sem comprar nem mexer no saldo', async () => {
    const chefe = await cookieDeQuem('chefe@x.com');
    const antes = (await app.pedir('/api/loja/eu', { cookie: chefe })).json;
    const pagos = (await app.pedir('/api/loja/catalogo')).json.itens.filter((i: { preco: unknown }) => i.preco).map((i: { id: string }) => i.id);
    expect(pagos.length).toBeGreaterThan(5);
    expect([...antes.inventario].sort()).toEqual([...pagos].sort());
    expect((await app.pedir('/api/loja/equipar', { cookie: chefe, metodo: 'PUT', corpo: { slot: 'moldura', itemId: 'moldura-neon' } })).status).toBe(204);
    expect((await app.pedir('/api/loja/equipar', { cookie: chefe, metodo: 'PUT', corpo: { slot: 'verso', itemId: 'verso-chita' } })).status).toBe(204);
    const depois = (await app.pedir('/api/loja/eu', { cookie: chefe })).json;
    expect(depois.equipados).toMatchObject({ moldura: 'moldura-neon', verso: 'verso-chita' });
    expect(depois.fichas).toBe(antes.fichas);
    expect(depois.extrato).toEqual(antes.extrato);
  });

  test('quem não é admin continua sem os itens que não comprou', async () => {
    const ana = await cookieDeQuem('ana@x.com');
    expect((await app.pedir('/api/loja/eu', { cookie: ana })).json.inventario).toEqual([]);
    expect((await app.pedir('/api/loja/equipar', { cookie: ana, metodo: 'PUT', corpo: { slot: 'moldura', itemId: 'moldura-neon' } })).status).toBe(403);
  });
});

describe('sem compra com dinheiro (docs/revisao: D2)', () => {
  test('catálogo só tem itens, todos de graça ou em Fichas; nada de pacotes nem pagamento', async () => {
    const cat = (await app.pedir('/api/loja/catalogo')).json;
    expect(Object.keys(cat)).toEqual(['itens']);
    expect(cat.itens.every((i: { preco: { moeda: string } | null }) => i.preco === null || i.preco.moeda === 'fichas')).toBe(true);
  });

  test('as rotas de pedido, webhook e retorno não existem mais', async () => {
    const ana = await cookieDeQuem('ana@x.com');
    const chefe = await cookieDeQuem('chefe@x.com');
    expect((await app.pedir('/api/loja/pedidos', { cookie: ana, corpo: { pacoteId: 'bolso' } })).status).toBe(404);
    expect((await app.pedir('/api/loja/pedidos/x', { cookie: ana })).status).toBe(404);
    expect((await app.pedir('/api/loja/webhook/infinitepay', { corpo: { order_nsu: 'x', transaction_nsu: 't', invoice_slug: 's' } })).status).toBe(404);
    expect((await app.pedir('/api/loja/retorno')).status).toBe(404);
    expect((await app.pedir('/api/admin/pedidos', { cookie: chefe })).status).toBe(404);
  });

  test('carteira não mostra mais Pila', async () => {
    const cookie = await cookieDeQuem('ana@x.com');
    expect((await app.pedir('/api/loja/eu', { cookie })).json).not.toHaveProperty('pila');
  });
});

describe('loja (HTTP)', () => {
  test('catálogo é público; carteira exige login e aplica cadastro + diário', async () => {
    const cat = await app.pedir('/api/loja/catalogo');
    expect(cat.status).toBe(200);
    expect(cat.json.itens.length).toBeGreaterThan(10);
    expect((await app.pedir('/api/loja/eu')).status).toBe(401);
    const cookie = await cookieDeQuem('ana@x.com');
    const eu = await app.pedir('/api/loja/eu', { cookie });
    expect(eu.json).toMatchObject({ fichas: 1100, inventario: [], equipados: {} });
    expect(eu.json.bonus.map((x: { motivo: string }) => x.motivo)).toEqual(['cadastro', 'diario']);
    expect((await app.pedir('/api/loja/eu', { cookie })).json.bonus).toEqual([]);
  });

  test('comprar e equipar; erros com mensagem', async () => {
    const cookie = await cookieDeQuem('ana@x.com');
    await app.pedir('/api/loja/eu', { cookie });
    expect((await app.pedir('/api/loja/comprar-item', { cookie, corpo: { itemId: 'verso-chita' } })).status).toBe(402);
    expect((await app.pedir('/api/loja/comprar-item', { cookie, corpo: { itemId: 'xyz' } })).status).toBe(404);
    expect((await app.pedir('/api/loja/equipar', { cookie, metodo: 'PUT', corpo: { slot: 'verso', itemId: 'verso-chita' } })).status).toBe(403);
    expect((await app.pedir('/api/loja/equipar', { cookie, metodo: 'PUT', corpo: { slot: 'tampo', itemId: 'tampo-feltro' } })).status).toBe(204);
    expect((await app.pedir('/api/loja/eu', { cookie })).json.equipados).toEqual({ tampo: 'tampo-feltro' });
  });

  test('item que era de Pila agora sai em Fichas (x20)', async () => {
    const cookie = await cookieDeQuem('ana@x.com');
    const anaId = (await app.pedir('/api/eu', { cookie })).json.usuario.id;
    expect((await app.pedir('/api/loja/eu', { cookie })).json.fichas).toBe(1100);
    // Moldura Corda custava 80 Pila: agora 1.600 Fichas.
    expect((await app.pedir('/api/loja/comprar-item', { cookie, corpo: { itemId: 'moldura-corda' } })).status).toBe(402);
    const chefe = await cookieDeQuem('chefe@x.com');
    expect((await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: chefe, corpo: { moeda: 'fichas', delta: 500, motivo: 'teste' } })).status).toBe(200);
    expect((await app.pedir('/api/loja/comprar-item', { cookie, corpo: { itemId: 'moldura-corda' } })).status).toBe(204);
    expect((await app.pedir('/api/loja/eu', { cookie })).json).toMatchObject({ fichas: 0, inventario: ['moldura-corda'] });
  });

  test('admin ajusta Fichas com motivo; Pila é recusado; não admin é barrado', async () => {
    const ana = await cookieDeQuem('ana@x.com');
    const anaId = (await app.pedir('/api/eu', { cookie: ana })).json.usuario.id;
    expect((await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: ana, corpo: { moeda: 'fichas', delta: 9999, motivo: 'eu mesmo' } })).status).toBe(403);
    const chefe = await cookieDeQuem('chefe@x.com');
    expect((await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: chefe, corpo: { moeda: 'fichas', delta: 50 } })).status).toBe(400);
    expect((await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: chefe, corpo: { moeda: 'pila', delta: 50, motivo: 'teste' } })).status).toBe(400);
    expect((await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: chefe, corpo: { moeda: 'fichas', delta: -1, motivo: 'tirar' } })).status).toBe(409);
    const ok = await app.pedir(`/api/admin/usuarios/${anaId}/ajuste`, { cookie: chefe, corpo: { delta: 5000, motivo: 'teste E2E' } });
    expect(ok.json).toEqual({ saldo: 5000 });
  });
});
