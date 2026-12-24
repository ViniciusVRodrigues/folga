// Seleção acumulada entre categorias e regras do modal de confirmação.
// O servidor decide de verdade; isto só evita pedir o que ele recusaria.

export function indexItems(categories) {
  const map = new Map();
  for (const c of categories || []) {
    for (const item of c.items || []) map.set(item.id, { item, category: c });
  }
  return map;
}

export function isSelectable(item) {
  return (item.action === 'clean' || item.action === 'admin') && item.risk !== 'high' && !item.protected;
}

/** Marcável sem pensar: risco baixo, sem admin, e nada de projeto em uso ou mexido nos últimos 30 dias. */
export const isSafe = (it) => it.risk === 'low' && it.action === 'clean' && !it.needsAdmin && !it.inUse && !(it.project && !it.preselect);

/** Pré-seleção do CTA: só o seguro, e nunca Downloads. */
export function safePreselect(categories) {
  const ids = [];
  for (const c of categories || []) {
    if (c.id === 'downloads') continue;
    for (const it of c.items || []) {
      if (isSafe(it)) ids.push(it.id);
    }
  }
  return ids;
}

/** Grupo dos arquivos e pastas escolhidos no mapa e em "Arquivos grandes". */
export const PICKS = 'picks';

/** Só o que se refaz sozinho pode sair de vez; de projeto em uso, nem isso: vai para a Lixeira. */
export function canChooseMode(item) {
  return item.regenerable === true && !item.inUse && item.action === 'clean' && item.permanent !== true;
}

/** O que se refaz sai de vez: a Lixeira é muito mais lenta e não devolve o espaço. `modeOf` manda o resto para a Lixeira. */
export const DEFAULT_MODE = 'delete';

export function createSelection() {
  const modes = new Map(); // id -> 'trash' | 'delete'
  return {
    has: (id) => modes.has(id),
    add(id) { if (!modes.has(id)) modes.set(id, DEFAULT_MODE); },
    remove(id) { modes.delete(id); },
    toggle(id) { if (modes.has(id)) modes.delete(id); else modes.set(id, DEFAULT_MODE); return modes.has(id); },
    clear() { modes.clear(); },
    replace(ids) { modes.clear(); for (const id of ids) modes.set(id, DEFAULT_MODE); },
    setAll(mode) { for (const id of modes.keys()) modes.set(id, mode === 'delete' ? 'delete' : 'trash'); },
    setMode(id, mode) { if (modes.has(id)) modes.set(id, mode === 'delete' ? 'delete' : 'trash'); },
    rawMode: (id) => modes.get(id),
    ids: () => [...modes.keys()],
    get size() { return modes.size; },
    /** Remove ids que não existem mais ou deixaram de ser selecionáveis. */
    reconcile(index) {
      for (const id of [...modes.keys()]) {
        const e = index.get(id);
        if (!e || !isSelectable(e.item)) modes.delete(id);
      }
    },
  };
}

export function modeOf(selection, item) {
  return canChooseMode(item) && selection.rawMode(item.id) === 'delete' ? 'delete' : 'trash';
}

export function isPermanent(selection, item) {
  return item.permanent === true || modeOf(selection, item) === 'delete';
}

/** IDs marcados, sem o que já está dentro de uma pasta também marcada: não conta nem apaga duas vezes. */
export function effectiveIds(selection, index) {
  const ids = selection.ids();
  const low = (p) => p.toLowerCase().replace(/\\+$/, '') + '\\';
  const picked = new Set(ids.map((id) => index.get(id)).filter((e) => e?.category.id === PICKS).map((e) => low(e.item.paths[0])));
  if (!picked.size) return ids;
  return ids.filter((id) => {
    const e = index.get(id);
    if (e?.category.id !== PICKS) return true;
    const parts = low(e.item.paths[0]).split('\\').slice(0, -1);
    for (let i = 1; i < parts.length; i++) if (picked.has(parts.slice(0, i).join('\\') + '\\')) return false;
    return true;
  });
}

export function selectionTotals(selection, index) {
  let count = 0, size = 0;
  for (const id of effectiveIds(selection, index)) {
    const e = index.get(id);
    if (!e) continue;
    count++; size += e.item.size || 0;
  }
  return { count, size };
}

/** Modelo do modal: grupos por categoria (sem admin), seção admin, o que está em uso (só conta com `withInUse`) e flags. */
export function buildModel(selection, categories, index = indexItems(categories), withInUse = false) {
  const ids = new Set(effectiveIds(selection, index));
  const groups = [];
  const admin = { items: [], subtotal: 0 };
  const inUse = { items: [], subtotal: 0 };
  let count = 0, total = 0, needsAck = false;
  for (const c of categories || []) {
    const lines = [];
    for (const item of c.items || []) {
      if (!ids.has(item.id) || !isSelectable(item)) continue;
      if (item.inUse) { inUse.items.push({ item, mode: modeOf(selection, item), permanent: isPermanent(selection, item), canChoose: canChooseMode(item) }); inUse.subtotal += item.size || 0; if (!withInUse) continue; }
      count++; total += item.size || 0;
      // o que se refaz sozinho ou vai para a Lixeira tem volta
      if (item.risk !== 'low' && isPermanent(selection, item)) needsAck = true;
      if (item.inUse) continue; // tem a seção dele
      const line = {
        item,
        mode: modeOf(selection, item),
        permanent: isPermanent(selection, item),
        canChoose: canChooseMode(item),
      };
      if (item.needsAdmin || item.action === 'admin') {
        admin.items.push({ ...line, category: c });
        admin.subtotal += item.size || 0;
      } else lines.push(line);
    }
    if (lines.length) {
      groups.push({ category: c, lines, subtotal: lines.reduce((s, l) => s + (l.item.size || 0), 0) });
    }
  }
  return { groups, admin, inUse, count, total, needsAck };
}

export function canConfirm(model, ack) {
  return model.count > 0 && (!model.needsAck || ack === true);
}

export function buildRequest(selection, index, withInUse = false) {
  const items = [];
  for (const id of effectiveIds(selection, index)) {
    const e = index.get(id);
    if (!e || !isSelectable(e.item) || (e.item.inUse && !withInUse)) continue;
    const x = { id, mode: modeOf(selection, e.item) };
    // o modal já avisou "Apaga de vez"; sem isso o servidor recusa (would-be-permanent)
    if (isPermanent(selection, e.item)) x.confirmPermanent = true;
    if (e.item.inUse) x.confirmInUse = true;
    items.push(x);
  }
  return items;
}
