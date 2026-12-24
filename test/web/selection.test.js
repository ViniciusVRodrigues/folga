import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCleanup } from '../../web/lib/mock-api.js';
import { indexItems, safePreselect, createSelection, selectionTotals, buildRequest, buildModel, canConfirm, modeOf } from '../../web/lib/selection.js';

const categories = buildCleanup(Date.now());
const index = indexItems(categories);

test('pré-seleção segura nunca inclui médio, admin, guiado ou downloads', () => {
  const ids = safePreselect(categories);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    const { item, category } = index.get(id);
    assert.equal(item.risk, 'low');
    assert.equal(item.action, 'clean');
    assert.ok(!item.needsAdmin);
    assert.notEqual(category.id, 'downloads');
  }
});
test('o total confere com a soma dos itens', () => {
  const sel = createSelection();
  const ids = safePreselect(categories);
  sel.replace(ids);
  const expected = ids.reduce((a, id) => a + index.get(id).item.size, 0);
  assert.deepEqual(selectionTotals(sel, index), { count: ids.length, size: expected });
});
test('pedido só leva itens selecionáveis e o modo vale só se regenerável', () => {
  const sel = createSelection();
  const all = [...index.keys()];
  sel.replace(all);
  for (const id of all) sel.setMode(id, 'delete');
  const req = buildRequest(sel, index);
  for (const r of req) {
    const it = index.get(r.id).item;
    assert.ok(it.action === 'clean' || it.action === 'admin');
    assert.notEqual(it.risk, 'high');
    if (r.mode === 'delete') assert.ok(it.regenerable && it.action === 'clean');
    assert.equal(r.mode, modeOf(sel, it));
  }
});
test('só o que sai de vez e não se refaz exige confirmação explícita', () => {
  const med = [...index.values()].find((e) => e.item.risk === 'medium' && e.item.action === 'clean' && !e.item.permanent);
  assert.ok(med);
  const sel = createSelection();
  sel.add(med.item.id);
  sel.setAll('trash');
  assert.equal(buildModel(sel, categories).needsAck, false, 'da Lixeira dá para voltar');
  const cats = [{ id: 'c', name: 'C', items: [{ ...med.item, permanent: true }] }];
  const model = buildModel(sel, cats);
  assert.equal(model.needsAck, true);
  assert.equal(canConfirm(model, false), false);
  assert.equal(canConfirm(model, true), true);
});
test('item permanente leva confirmPermanent no pedido', () => {
  const item = { id: 'x.perm', name: 'X', size: 1, risk: 'low', action: 'clean', needsAdmin: false, permanent: true, regenerable: true, paths: ['C:/x'] };
  const idx = indexItems([{ id: 'c', name: 'C', items: [item] }]);
  const sel = createSelection();
  sel.replace(['x.perm']);
  assert.deepEqual(buildRequest(sel, idx), [{ id: 'x.perm', mode: 'trash', confirmPermanent: true }]);
});

test('projeto em uso ou mexido há pouco não entra no botão de limpar, e só vai no pedido com o sim à parte', () => {
  const dev = (id, o) => ({ id, name: id, size: 10, risk: 'low', action: 'clean', regenerable: true, paths: ['C:\\' + id], project: { root: 'C:\\' + id }, ...o });
  const cats = [{ id: 'dev', name: 'Dev', items: [dev('uso', { inUse: 'session', preselect: false }), dev('ontem', { preselect: false }), dev('velho', { preselect: true })] }];
  assert.deepEqual(safePreselect(cats), ['velho']);
  const idx = indexItems(cats);
  const sel = createSelection();
  sel.replace(['uso', 'velho']);
  assert.deepEqual(buildRequest(sel, idx).map((x) => x.id), ['velho']);
  assert.deepEqual([buildModel(sel, cats).total, buildModel(sel, cats, idx, true).total], [10, 20]);
  assert.deepEqual(buildRequest(sel, idx, true).map((x) => [x.id, x.confirmInUse]), [['uso', true], ['velho', undefined]]);
});

test('sem escolher nada, o que se refaz sai de vez; o resto e o projeto em uso vão para a Lixeira', () => {
  const it = (id, o) => ({ id, name: id, size: 1, risk: 'low', action: 'clean', paths: ['C:\\' + id], ...o });
  const idx = indexItems([{ id: 'c', name: 'C', items: [it('cache', { regenerable: true }), it('download', { regenerable: false }), it('uso', { regenerable: true, inUse: 'session' })] }]);
  const sel = createSelection();
  sel.replace([...idx.keys()]);
  const pedido = () => buildRequest(sel, idx, true).map((x) => [x.id, x.mode, !!x.confirmPermanent]);
  assert.deepEqual(pedido(), [['cache', 'delete', true], ['download', 'trash', false], ['uso', 'trash', false]]);
  sel.setAll('trash');
  assert.deepEqual(pedido().map((x) => x[1]), ['trash', 'trash', 'trash']);
});

test('pasta marcada no mapa já leva o que está dentro dela', () => {
  const pick = (p, size) => ({ id: 'p:' + p, name: p, size, risk: 'medium', action: 'clean', paths: [p], pick: true });
  const items = [pick('C:\\a', 100), pick('C:\\a\\b\\c.bin', 40), pick('C:\\ab', 5)];
  const idx = indexItems([{ id: 'picks', name: 'P', items }]);
  const sel = createSelection();
  sel.replace(items.map((i) => i.id));
  assert.deepEqual(selectionTotals(sel, idx), { count: 2, size: 105 });
  assert.deepEqual(buildRequest(sel, idx).map((x) => x.id), ['p:C:\\a', 'p:C:\\ab']);
});
