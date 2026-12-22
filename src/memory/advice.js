// Recomendações de teto do WSL/Docker e de pagefile. Só orientação: nada aqui altera o PC.
export const GB = 1024 ** 3;
const evenGB = (bytes) => Math.ceil(bytes / GB / 2) * 2 * GB;

/**
 * Teto do WSL. Uso medido agora (dentro da VM) com 50% de folga, entre 4 GB e metade da RAM.
 * Só manda baixar teto acima de 30% da RAM: num teto já pequeno, uma medida de hora calma enganaria.
 */
export function adviseWsl({ ram, ceiling, source, used }) {
  if (!used || !ceiling) return { level: 'unknown', suggested: null };
  const half = Math.max(4, Math.round(ram / GB / 2)) * GB;
  const suggested = Math.min(half, Math.max(4 * GB, evenGB(used * 1.5)));
  if (used >= ceiling * 0.85) return suggested > ceiling ? { level: 'raise', suggested } : { level: 'full', suggested: null };
  if (source === 'default' && suggested <= ceiling * 0.75) return { level: 'set', suggested };
  if (suggested <= ceiling * 0.6 && ceiling > ram * 0.3) return { level: 'lower', suggested };
  return { level: 'ok', suggested: null };
}

/**
 * Pagefile. O limite de commit é RAM + pagefile e precisa cobrir o pico com folga
 * (learn.microsoft.com, "How to determine the appropriate page file size for 64-bit versions of Windows").
 */
export function advisePagefile({ ram, commit, mode, size }) {
  if (mode === 'none') return { level: 'enable', suggested: null };
  if (mode === 'auto') return { level: 'ok', suggested: null };
  const total = (margin) => Math.max(4 * GB, evenGB(commit.peak * margin - ram));
  if (commit.peak >= commit.limit * 0.9) return { level: 'raise', suggested: Math.max(total(1.25), evenGB(size + 1)) };
  const roomy = total(1.5);
  if (size - roomy >= 16 * GB && roomy <= size * 0.6) return { level: 'lower', suggested: roomy };
  return { level: 'ok', suggested: null };
}

/** Registro PagingFiles: "?:\pagefile.sys" ou tamanhos 0 0 = o Windows gerencia. */
export function pagefileMode(config, files) {
  if (!config.length && !files.length) return 'none';
  return config.some((l) => /^\?:/.test(l) || !/\s[1-9]\d*\s+[1-9]\d*\s*$/.test(l)) || !config.length ? 'auto' : 'fixed';
}
