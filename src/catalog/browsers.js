import path from 'node:path';
import { measure, dynId, makeItem, listDirs, pathKey, isDir } from './util.js';

const j = path.join;

/* ---------------- Navegadores ---------------- */

/** Navegadores com a pasta "User Data" do Chromium: um ou mais perfis (Default, Profile N) dentro dela. */
const CHROMIUM = [
  { key: 'chrome', name: 'Chrome', dir: (L) => j(L.localAppData, 'Google', 'Chrome', 'User Data') },
  { key: 'edge', name: 'Edge', dir: (L) => j(L.localAppData, 'Microsoft', 'Edge', 'User Data') },
  { key: 'brave', name: 'Brave', dir: (L) => j(L.localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data') },
  { key: 'vivaldi', name: 'Vivaldi', dir: (L) => j(L.localAppData, 'Vivaldi', 'User Data') },
  { key: 'chromium', name: 'Chromium', dir: (L) => j(L.localAppData, 'Chromium', 'User Data') },
];
/** Opera guarda o perfil (senhas, cookies) em Roaming e só o cache em Local: lemos só o Local, sem perfis. */
const OPERA = [
  { key: 'opera', name: 'Opera', dir: (L) => j(L.localAppData, 'Opera Software', 'Opera Stable') },
  { key: 'operagx', name: 'Opera GX', dir: (L) => j(L.localAppData, 'Opera Software', 'Opera GX Stable') },
];
/** Só pastas de cache do Chromium, por nome exato. Nunca Network (cookies), Snapshots, Sessions, Extensions, blob_storage… */
export const CHROMIUM_CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'DawnCache', 'Media Cache'];
/** Caches de shader que ficam na raiz de "User Data", comuns a todos os perfis. */
const CHROMIUM_ROOT_CACHE_DIRS = ['ShaderCache', 'GrShaderCache', 'GraphiteDawnCache'];
/** Só o cache dos service workers (páginas e scripts offline). WebStorage, IndexedDB e Local Storage são dados dos sites: ficam de fora. */
const SITE_DIRS = [j('Service Worker', 'CacheStorage'), j('Service Worker', 'ScriptCache')];
/** Perfil do Firefox em Local: só cache (cookies e senhas ficam no perfil de Roaming). */
const FIREFOX_CACHE_DIRS = ['cache2', 'startupCache', 'shader-cache', 'thumbnails', 'jumpListCache'];

const CACHE_WHAT = 'Cópias de páginas, imagens e scripts que o navegador guarda para abrir sites mais rápido.';
const CACHE_AFTER = 'Os sites carregam de novo e podem abrir mais devagar na primeira visita. Você continua logado, e senhas, histórico e favoritos não são tocados.';

async function existing(paths) {
  const out = [];
  for (const p of paths) if (await isDir(p)) out.push(p);
  return out;
}

async function cacheItem({ id, group, name, whatItIs, afterCleaning, root, dirs }) {
  const paths = await existing(dirs.map((d) => j(root, d)));
  if (!paths.length) return [];
  const m = await measure(paths);
  if (!m.size) return [];
  return [makeItem({
    id, category: 'browsers', group, name, whatItIs, afterCleaning,
    risk: 'low', action: 'clean', method: 'trash-contents', regenerable: true, preselect: true,
    paths, roots: paths, size: m.size, unreadable: m.unreadable > 0,
  })];
}

export async function browserItems(L) {
  // cada navegador mede em paralelo: o Chrome com vários perfis pode levar dezenas de segundos
  const parts = await Promise.all([
    ...CHROMIUM.map((b) => chromiumItems(L, b)),
    ...OPERA.map((b) => operaItems(L, b)),
    firefoxItems(L),
  ]);
  return parts.flat();
}

async function chromiumItems(L, b) {
  const items = [];
  {
    const ud = b.dir(L);
    const profiles = await listDirs(ud, (n) => n === 'Default' || /^Profile \d+$/.test(n));
    for (const prof of profiles) {
      const pname = path.basename(prof);
      items.push(...await cacheItem({
        id: dynId(`browsers.${b.key}.cache`, prof), group: b.name, name: `${b.name} (${pname}): cache`,
        whatItIs: CACHE_WHAT, afterCleaning: CACHE_AFTER, root: prof, dirs: CHROMIUM_CACHE_DIRS,
      }));
      const site = await existing(SITE_DIRS.map((d) => j(prof, d)));
      const sm = site.length ? await measure(site) : null;
      if (sm && sm.size) {
        items.push(makeItem({
          id: dynId(`browsers.${b.key}.sitedata`, prof), category: 'browsers', group: b.name,
          name: `${b.name} (${pname}): dados de sites offline`,
          whatItIs: 'Cópias que sites guardam no navegador para funcionar offline e abrir rápido (cache dos service workers).',
          afterCleaning: 'Alguns sites voltam a baixar o que guardavam para funcionar sem internet. Senhas, cookies e dados salvos pelos sites (como o Local Storage) não são tocados.',
          risk: 'medium', action: 'clean', method: 'trash-contents', regenerable: false, preselect: false,
          paths: site, roots: [prof], size: sm.size, unreadable: sm.unreadable > 0,
        }));
      }
    }
    if (profiles.length) {
      items.push(...await cacheItem({
        id: dynId(`browsers.${b.key}.shaders`, ud), group: b.name, name: `${b.name}: cache de gráficos (shaders)`,
        whatItIs: 'Peças de gráficos já prontas que o navegador guarda para desenhar páginas mais rápido.',
        afterCleaning: 'O navegador refaz o cache. A primeira abertura de páginas pesadas pode ser um pouco mais lenta.',
        root: ud, dirs: CHROMIUM_ROOT_CACHE_DIRS,
      }));
    }
  }
  return items;
}

async function operaItems(L, b) {
  const items = [];
  {
    const dir = b.dir(L);
    items.push(...await cacheItem({
      id: dynId(`browsers.${b.key}.cache`, dir), group: b.name, name: `${b.name}: cache`,
      whatItIs: CACHE_WHAT, afterCleaning: CACHE_AFTER, root: dir, dirs: [...CHROMIUM_CACHE_DIRS, ...CHROMIUM_ROOT_CACHE_DIRS],
    }));
  }
  return items;
}

// Firefox: cache fica em Local, por perfil
async function firefoxItems(L) {
  const items = [];
  for (const prof of await listDirs(j(L.localAppData, 'Mozilla', 'Firefox', 'Profiles'))) {
    items.push(...await cacheItem({
      id: dynId('browsers.firefox.cache', prof), group: 'Firefox', name: `Firefox (${path.basename(prof)}): cache`,
      whatItIs: CACHE_WHAT, afterCleaning: CACHE_AFTER, root: prof, dirs: FIREFOX_CACHE_DIRS,
    }));
  }
  return items;
}

/** Grupos verificados por `browserItems`, mesmo quando vazios. */
export const BROWSER_GROUPS = [...CHROMIUM.map((b) => b.name), ...OPERA.map((b) => b.name), 'Firefox'];

/* ---------------- Apps com Chromium embutido (Electron) ---------------- */

export const ELECTRON_GROUP = 'Apps com Chromium embutido';
/** Só estas pastas são cache. Nunca Partitions, Local Storage, IndexedDB, WebStorage, Network (cookies) ou dados do app. */
export const ELECTRON_CACHE_DIRS = [...CHROMIUM_CACHE_DIRS, 'GrShaderCache', 'ShaderCache', 'CachedData'];

/**
 * Acha aplicativos com Chromium embutido (pasta com `Code Cache` e `GPUCache` em Roaming ou Local) e oferece só o cache.
 * `known` = pastas (por `pathKey`) que itens fixos do catálogo já listam: não se repetem.
 */
export async function electronAppItems(L, known = new Set()) {
  const seen = new Set();
  const found = [];
  for (const root of [L.appData, L.localAppData]) {
    const dirs = await listDirs(root);
    const embeds = await Promise.all(dirs.map(async (d) => await isDir(j(d, 'Code Cache')) && isDir(j(d, 'GPUCache'))));
    for (const [i, dir] of dirs.entries()) {
      const app = path.basename(dir);
      if (!embeds[i] || seen.has(app.toLowerCase())) continue;
      // um item fixo já cuida desta pasta (Discord, VS Code…): não vira um segundo item
      const key = pathKey(dir);
      if ([...known].some((k) => k.startsWith(key + path.sep) || k.startsWith(key + '/'))) continue;
      seen.add(app.toLowerCase());
      found.push([app, dir]);
    }
  }
  const items = await Promise.all(found.map(async ([app, dir]) => {
    const paths = (await existing(ELECTRON_CACHE_DIRS.map((d) => j(dir, d)))).filter((p) => !known.has(pathKey(p)));
    if (!paths.length) return null;
    const m = await measure(paths);
    if (!m.size) return null;
    return makeItem({
      id: dynId('apps.electron', dir), category: 'apps', group: ELECTRON_GROUP, name: `Cache de ${app}`,
      whatItIs: `Arquivos temporários do ${app} (imagens, código e gráficos já preparados) para abrir mais rápido.`,
      afterCleaning: 'O programa recria o cache sozinho. Na primeira vez pode abrir um pouco mais devagar. Seus dados e sua conta não são tocados.',
      risk: 'low', action: 'clean', method: 'trash-contents', regenerable: true, preselect: true,
      paths, roots: paths, size: m.size, unreadable: m.unreadable > 0,
    });
  }));
  return items.filter(Boolean);
}
