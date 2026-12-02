import type { Request, Response, Router } from 'express';
import type { CarteiraApi, CatalogoApi } from '../api/tipos';
import { registrarAuditoria } from '../repo/auditoria';
import { ITENS } from '../loja/catalogo';
import { carteiraDe, extrato, movimentar, SaldoInsuficiente } from '../repo/carteira';
import { comprarItem, equipadosDe, equipar, inventarioDe } from '../repo/loja';
import { type Usuario, usuarioPorId } from '../repo/usuarios';
import type { Servicos } from '../servicos';
import { log } from '../log';

const ERROS_COMPRA = {
  inexistente: [404, 'item não existe'],
  gratis: [400, 'esse item é de graça: é só equipar'],
  'ja-tem': [409, 'você já tem esse item'],
  saldo: [402, 'saldo insuficiente'],
} as const;

export interface DepsLoja {
  s: Servicos;
  usuarioDe: (req: Request) => Promise<Usuario | null>;
  /** Admin tem todos os itens da loja (sem comprar): ver `equipar`. */
  ehAdmin?: (u: Usuario) => boolean;
}

/** Rotas da loja em `/api/loja/*`. */
export function rotasLoja(api: Router, d: DepsLoja): void {
  const { s, usuarioDe } = d;
  const ehAdmin = d.ehAdmin ?? (() => false);
  const TODOS_PAGOS = ITENS.filter((i) => i.preco).map((i) => i.id);
  const logado = async (req: Request, res: Response): Promise<Usuario | null> => {
    const u = await usuarioDe(req);
    if (!u) res.status(401).json({ erro: 'entre na sua conta' });
    return u;
  };

  api.get('/loja/catalogo', (_req, res) => {
    const c: CatalogoApi = { itens: [...ITENS] };
    res.json(c);
  });

  api.get('/loja/eu', async (req, res) => {
    const u = await logado(req, res);
    if (!u) return;
    const c = await carteiraDe(s.banco, u.id, s.agora());
    const [inv, eq, ext, conta] = await Promise.all([inventarioDe(s.banco, u.id), equipadosDe(s.banco, u.id), extrato(s.banco, u.id), usuarioPorId(s.banco, u.id)]);
    const r: CarteiraApi = {
      fichas: c.fichas,
      inventario: ehAdmin(u) ? [...new Set([...inv, ...TODOS_PAGOS])] : inv,
      equipados: eq,
      avatar: conta?.avatar ?? null,
      bonus: c.bonus,
      extrato: ext.map((x) => ({ ...x, criadoEm: x.criadoEm.toISOString() })),
    };
    res.json(r);
  });

  api.post('/loja/comprar-item', async (req, res) => {
    const u = await logado(req, res);
    if (!u) return;
    const r = await comprarItem(s.banco, u.id, req.body?.itemId);
    if (r !== 'ok') {
      const [status, erro] = ERROS_COMPRA[r];
      return void res.status(status).json({ erro });
    }
    res.status(204).end();
  });

  api.put('/loja/equipar', async (req, res) => {
    const u = await logado(req, res);
    if (!u) return;
    const itemId = req.body?.itemId === null ? null : req.body?.itemId;
    const r = await equipar(s.banco, u.id, req.body?.slot, itemId, { liberarTudo: ehAdmin(u) });
    if (r === 'invalido') return void res.status(400).json({ erro: 'item ou lugar inválido' });
    if (r === 'nao-tem') return void res.status(403).json({ erro: 'você ainda não tem esse item' });
    res.status(204).end();
  });
}

/** Rotas de admin da loja (já atrás do porteiro de `/api/admin`). */
export function rotasAdminLoja(admin: Router, s: Servicos): void {
  /** Ajuste manual de Fichas. Fica no extrato como `ajuste_admin` e na auditoria. */
  admin.post('/usuarios/:id/ajuste', async (req, res) => {
    const id = Number(req.params.id);
    // Só Fichas: a moeda paga (Pila) saiu; o campo continua aceito para clientes antigos.
    const moeda = req.body?.moeda ?? 'fichas';
    const delta = req.body?.delta;
    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.trim().slice(0, 120) : '';
    if (!Number.isInteger(id) || id <= 0) return void res.status(400).json({ erro: 'id inválido' });
    if (moeda !== 'fichas' || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1_000_000) {
      return void res.status(400).json({ erro: 'ajuste inválido' });
    }
    if (!motivo) return void res.status(400).json({ erro: 'diga o motivo do ajuste' });
    if (!(await usuarioPorId(s.banco, id))) return void res.status(404).json({ erro: 'usuário não encontrado' });
    try {
      const adminId = (res.locals.admin as Usuario).id;
      const saldo = await s.banco.transaction(async (tx) => {
        const novo = await movimentar(tx, id, moeda, delta, 'ajuste_admin', motivo);
        await registrarAuditoria(tx, { adminId, acao: 'ajuste_saldo', alvoId: id, detalhe: { moeda, delta, motivo } }, s.agora());
        return novo;
      });
      log.info('admin_ajuste', { admin: (res.locals.admin as Usuario).apelido, alvoId: id, moeda, delta, motivo });
      res.json({ saldo });
    } catch (e) {
      if (e instanceof SaldoInsuficiente) return void res.status(409).json({ erro: 'o saldo ficaria negativo' });
      throw e;
    }
  });
}
