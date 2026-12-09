// Fotografa os estilos computados de cada elemento (e de ::before/::after) em várias telas,
// larguras, temas e com/sem movimento reduzido. Serve para refatorar CSS sem mudar o visual:
// rode antes e depois e compare.
//
//   node scripts/estilos-computados.mjs fotografar <url-base> <saida.json>
//   node scripts/estilos-computados.mjs comparar <antes.json> <depois.json> [ruido.json]
//
// O ruído (propriedades que mudam sozinhas: animação, relógio, cartas sorteadas) sai de duas
// fotografias do mesmo código: `comparar a.json b.json` grava o ruído com --gravar-ruido.
//
// CONTA=admin.qa@teste.dev fotografa as telas com conta (perfil, histórico, admin, loja). Precisa
// de um servidor com TRUCO_EMAIL_TESTE=1 e esse e-mail em ADMIN_EMAILS: o script entra pelo link
// de teste (/api/teste/emails) uma vez e reaproveita a sessão em todos os casos.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const TELAS = [
  { nome: 'inicio', rota: '/' },
  { nome: 'manual', rota: '/#/como-jogar' },
  { nome: 'privacidade', rota: '/#/privacidade' },
  { nome: 'salas', rota: '/#/salas' },
  { nome: 'ranking', rota: '/#/ranking/paulista' },
  { nome: 'loja', rota: '/#/loja/verso' },
  { nome: 'entrar', rota: '/#/entrar' },
  { nome: 'tutorial', rota: '/', acao: 'tutorial' },
  { nome: 'tutorial-cadeiras', rota: '/', acao: 'tutorial', vista: 'cadeiras' },
];
const TELAS_CONTA = [
  { nome: 'perfil', rota: '/#/perfil' },
  { nome: 'perfil-pontos', rota: '/#/perfil?aba=pontos' },
  { nome: 'perfil-conquistas', rota: '/#/perfil?aba=conquistas' },
  { nome: 'historico', rota: '/#/historico' },
  { nome: 'loja', rota: '/#/loja/verso' },
  { nome: 'admin', rota: '/#/admin' },
  { nome: 'admin-pedidos', rota: '/#/admin/pedidos' },
  { nome: 'admin-auditoria', rota: '/#/admin/auditoria' },
  { nome: 'admin-partidas', rota: '/#/admin/partidas' },
];
// LARGURAS=1440x900,360x740 troca a lista padrão.
const LARGURAS = process.env.LARGURAS
  ? process.env.LARGURAS.split(',').map((t) => t.split('x').map(Number))
  : [
      [320, 568],
      [390, 844],
      [1280, 800],
    ];
const TEMAS = ['claro', 'escuro'];

/** Coleta no navegador: caminho do elemento → "prop:valor;..." */
function coletar() {
  const caminho = (el) => {
    const partes = [];
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      let i = 1;
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) i++;
      const cls = typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).sort().join('.') : '';
      partes.unshift(`${e.tagName.toLowerCase()}${cls}:${i}`);
    }
    return partes.join('>');
  };
  // Variáveis CSS declaradas em qualquer folha (o getComputedStyle não as enumera).
  const vars = new Set();
  for (const sh of document.styleSheets) {
    let regras;
    try {
      regras = sh.cssRules;
    } catch {
      continue;
    }
    const andar = (rs) => {
      for (const r of rs) {
        if (r.style) for (const p of r.style) if (p.startsWith('--')) vars.add(p);
        if (r.cssRules) andar(r.cssRules);
      }
    };
    andar(regras);
  }
  const listaVars = [...vars].sort();
  const foto = (cs, comVars) => {
    const out = [];
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (p.startsWith('--')) continue;
      out.push(p + ':' + cs.getPropertyValue(p));
    }
    if (comVars) for (const v of listaVars) out.push(v + ':' + cs.getPropertyValue(v).trim());
    return out.join(';');
  };
  const res = {};
  const todos = [document.documentElement, ...document.querySelectorAll('body, body *')];
  for (const el of todos) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const k = el === document.documentElement ? 'html' : caminho(el);
    const ehRaiz = el === document.documentElement || el === document.body;
    res[k] = foto(getComputedStyle(el), ehRaiz);
    for (const ps of ['::before', '::after']) {
      const c = getComputedStyle(el, ps);
      if (c.content && c.content !== 'none' && c.content !== 'normal') res[k + ps] = foto(c, false);
    }
  }
  return res;
}

async function entrar(nav, base, email) {
  const ctx = await nav.newContext();
  const pg = await ctx.newPage();
  await pg.goto(base + '/#/entrar');
  await pg.getByLabel('E-mail').fill(email);
  await pg.getByRole('button', { name: 'Enviar link' }).click();
  await pg.getByText(/Enviamos um link/).waitFor();
  const { emails } = await (await pg.request.get(base + '/api/teste/emails')).json();
  await pg.goto(emails.filter((e) => e.para === email).at(-1).link);
  await pg.getByTestId('usuario-logado').waitFor({ timeout: 15000 });
  const estado = await ctx.storageState();
  await ctx.close();
  return estado;
}

async function fotografar(base, saida) {
  const nav = await chromium.launch();
  const resultado = {};
  const conta = process.env.CONTA;
  const estado = conta ? await entrar(nav, base, conta) : undefined;
  const telas = conta ? TELAS_CONTA : TELAS;
  for (const tema of TEMAS)
    for (const reduzido of [false, true])
      for (const [w, h] of LARGURAS) {
        const ctx = await nav.newContext({ storageState: estado, viewport: { width: w, height: h }, reducedMotion: reduzido ? 'reduce' : 'no-preference' });
        await ctx.addInitScript((t) => {
          localStorage.setItem('truco:tema', t);
          localStorage.setItem('truco.guiaOrdem', '1');
          if (!location.hash.includes('tutorial-zero')) localStorage.setItem('truco:tutorial', 'pulado');
        }, tema);
        const pg = await ctx.newPage();
        for (const tela of telas) {
          const chave = `${tela.nome}|${w}x${h}|${tema}|${reduzido ? 'reduzido' : 'normal'}`;
          try {
            await pg.goto(base + tela.rota, { waitUntil: 'networkidle' });
            if (tela.acao === 'tutorial') {
              await pg.getByLabel('Apelido').fill('Foto');
              await pg.getByRole('button', { name: 'Tutorial', exact: true }).click();
              await pg.locator('.tela-mesa').waitFor({ timeout: 15000 });
              if (tela.vista === 'cadeiras') {
                await pg.getByRole('button', { name: 'Visual da mesa' }).click();
                await pg.getByRole('button', { name: 'Cadeiras (vista de cima)' }).click();
                await pg.locator(".tela-mesa[data-visualizacao='cadeiras']").waitFor();
              }
            }
            await pg.waitForTimeout(800);
            resultado[chave] = await pg.evaluate(coletar);
          } catch (e) {
            resultado[chave] = { __erro: String(e).slice(0, 200) };
          }
          process.stdout.write('.');
        }
        await ctx.close();
      }
  await nav.close();
  writeFileSync(saida, JSON.stringify(resultado));
  console.log(`\n${Object.keys(resultado).length} fotos em ${saida}`);
}

const separar = (s) => {
  const m = new Map();
  for (const par of s.split(';')) {
    const i = par.indexOf(':');
    if (i > 0) m.set(par.slice(0, i), par.slice(i + 1));
  }
  return m;
};

function comparar(aArq, bArq, ruidoArq, gravarRuido) {
  const a = JSON.parse(readFileSync(aArq, 'utf8'));
  const b = JSON.parse(readFileSync(bArq, 'utf8'));
  const ruido = ruidoArq && !gravarRuido ? JSON.parse(readFileSync(ruidoArq, 'utf8')) : {};
  const novoRuido = {};
  const difs = [];
  let elementos = 0;
  for (const caso of Object.keys(a)) {
    const ea = a[caso];
    const eb = b[caso];
    if (!eb) {
      difs.push(`${caso}: caso sumiu`);
      continue;
    }
    if (ea.__erro || eb.__erro) {
      difs.push(`${caso}: erro ${ea.__erro ?? ''} ${eb.__erro ?? ''}`);
      continue;
    }
    for (const k of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
      elementos++;
      const rk = `${caso}#${k}`;
      if (ruido[rk] === '*') continue;
      if (!(k in ea) || !(k in eb)) {
        if (gravarRuido) novoRuido[rk] = '*';
        else difs.push(`${caso} ${k}: elemento ${k in ea ? 'sumiu' : 'novo'}`);
        continue;
      }
      if (ea[k] === eb[k]) continue;
      const ma = separar(ea[k]);
      const mb = separar(eb[k]);
      for (const p of new Set([...ma.keys(), ...mb.keys()])) {
        if (ma.get(p) === mb.get(p)) continue;
        if (ruido[rk]?.includes?.(p)) continue;
        if (gravarRuido) (novoRuido[rk] ??= []).push(p);
        else difs.push(`${caso} ${k} ${p}: ${ma.get(p)} → ${mb.get(p)}`);
      }
    }
  }
  if (gravarRuido) {
    writeFileSync(ruidoArq, JSON.stringify(novoRuido));
    console.log(`ruído gravado: ${Object.keys(novoRuido).length} elementos instáveis em ${ruidoArq}`);
    return;
  }
  console.log(`${elementos} elementos comparados, ${difs.length} diferenças`);
  for (const d of difs.slice(0, 300)) console.log(d);
}

const [modo, x, y, z, w] = process.argv.slice(2);
if (modo === 'fotografar') await fotografar(x, y);
else if (modo === 'comparar') comparar(x, y, z, w === '--gravar-ruido');
else console.log('uso: fotografar <url> <saida> | comparar <a> <b> [ruido] [--gravar-ruido]');
