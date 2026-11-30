/** Ordem personalizada do card «Viaturas Inoperantes» na home (persiste no reload). */
export const HOME_INOPERANTES_ORDER_STORAGE_KEY = "sot-home-inoperantes-order-v1";

export function normalizeInoperanteOrderKey(placa: string): string {
  return placa.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function readHomeInoperantesOrder(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HOME_INOPERANTES_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is string => typeof p === "string")
      .map((p) => p.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function writeHomeInoperantesOrder(placas: readonly string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HOME_INOPERANTES_ORDER_STORAGE_KEY, JSON.stringify([...placas]));
  } catch {
    /* quota / private mode */
  }
}

/** Aplica ordem guardada; placas novas (sem ordem) vão no fim, estáveis por locale. */
export function applyHomeInoperantesOrder<T extends { placa: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  if (items.length <= 1) return [...items];
  const orderIndex = new Map(
    order.map((p, i) => [normalizeInoperanteOrderKey(p), i] as const),
  );
  return [...items].sort((a, b) => {
    const ia = orderIndex.get(normalizeInoperanteOrderKey(a.placa));
    const ib = orderIndex.get(normalizeInoperanteOrderKey(b.placa));
    if (ia === undefined && ib === undefined) {
      return a.placa.localeCompare(b.placa, "pt-BR");
    }
    if (ia === undefined) return 1;
    if (ib === undefined) return -1;
    return ia - ib;
  });
}

export function reorderHomeInoperantesByKey(
  items: readonly { placa: string }[],
  fromKey: string,
  toKey: string,
): string[] {
  const keys = items.map((x) => normalizeInoperanteOrderKey(x.placa));
  const from = keys.indexOf(normalizeInoperanteOrderKey(fromKey));
  const to = keys.indexOf(normalizeInoperanteOrderKey(toKey));
  if (from < 0 || to < 0 || from === to) {
    return items.map((x) => x.placa);
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next.map((x) => x.placa);
}
