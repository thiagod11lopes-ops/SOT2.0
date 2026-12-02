import { idbGetJson, idbSetJson } from "./indexedDb";
import { isFirebaseOnlyOnlineActive } from "./firebaseOnlyOnlinePolicy";
import {
  DETALHE_SERVICO_AUSENCIA_TIPO_DEFAULT,
  resolveAusenciaTipo,
} from "./detalheServicoAusencia";
import type {
  DetalheServicoRodapeAssinatura,
  DetalheServicoSheetSnapshot,
} from "./generateDetalheServicoMotoristaPdf";

/** Período de ausência (datas inclusivas, ISO `YYYY-MM-DD`). */
export type DetalheServicoFeriasPeriodo = {
  inicio: string;
  fim: string;
  /** Tipo de ausência; omitido em dados antigos = Férias. */
  tipo?: string;
};

/** Por mês (`YYYY-MM`), mapa motorista (chave normalizada) → até 3 períodos. */
export type DetalheServicoFeriasPorMes = Record<string, Record<string, DetalheServicoFeriasPeriodo[]>>;

export type DetalheServicoPortraitRow = {
  motorista1: string;
  motorista2: string;
  retem: string;
};

/**
 * Substituição de serviço num dia: quem ficou com X no «S» cede as viaturas
 * (só para vistoria nesse dia) a quem entrou com «S» no lugar.
 */
export type DetalheServicoSubstituicaoDia = {
  fromMotorista: string;
  toMotorista: string;
};

export type DetalheServicoBundle = {
  version: 1;
  sheets: Record<string, DetalheServicoSheetSnapshot>;
  rodapes: Record<string, DetalheServicoRodapeAssinatura>;
  columnGrayByMonth: Record<string, Record<string, boolean>>;
  /** Férias por mês (opcional em dados antigos). */
  feriasByMonth: DetalheServicoFeriasPorMes;
  /**
   * Snapshot da grelha do mês antes da primeira marcação com X em «S»/«RO» (ver `detalhe-servico-sheet`).
   * Usado para alternar entre o detalhe original e as alterações posteriores.
   */
  originalSheetBeforeFirstXByMonth?: Record<string, DetalheServicoSheetSnapshot>;
  /** Modo retrato por mês: chave da data (`YYYY-MM-DD`) -> Motorista 1, Motorista 2 e Retém. */
  portraitByMonth?: Record<string, Record<string, DetalheServicoPortraitRow>>;
  /**
   * Por data ISO (`YYYY-MM-DD`): trocas de serviço (X → substituto com S).
   * Usado na vistoria desse dia; não altera os vínculos permanentes.
   */
  servicoSubstituicoesByDay?: Record<string, DetalheServicoSubstituicaoDia[]>;
};

const IDB_KEY = "sot-detalhe-servico-bundle-v2";
/** Chave antiga em `localStorage` (migração única). */
const LEGACY_BUNDLE_LS_KEY = "sot-detalhe-servico-bundle-v2";
const LEGACY_SHEET_PREFIX = "sot-detalhe-servico-sheet-v1:";
const LEGACY_RODAPE_PREFIX = "sot-detalhe-servico-rodape-v1:";

export function emptyRodapeAssinatura(): DetalheServicoRodapeAssinatura {
  return { nome: "", postoGraduacao: "", funcao: "" };
}

export function emptyDetalheServicoBundle(): DetalheServicoBundle {
  return {
    version: 1,
    sheets: {},
    rodapes: {},
    columnGrayByMonth: {},
    feriasByMonth: {},
    portraitByMonth: {},
  };
}

function normalizeSheet(raw: unknown): DetalheServicoSheetSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { rows?: unknown; cells?: unknown };
  if (!Array.isArray(o.rows)) return null;
  const cells =
    o.cells && typeof o.cells === "object" && o.cells !== null
      ? (o.cells as Record<string, Record<string, string>>)
      : {};
  return { rows: o.rows as string[], cells };
}

function normalizeRodape(raw: unknown): DetalheServicoRodapeAssinatura {
  if (!raw || typeof raw !== "object") return emptyRodapeAssinatura();
  const o = raw as Record<string, unknown>;
  return {
    nome: typeof o.nome === "string" ? o.nome : "",
    postoGraduacao: typeof o.postoGraduacao === "string" ? o.postoGraduacao : "",
    funcao: typeof o.funcao === "string" ? o.funcao : "",
  };
}

function normalizeFeriasPeriodo(p: unknown): DetalheServicoFeriasPeriodo | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  const inicio = typeof o.inicio === "string" ? o.inicio.trim() : "";
  const fim = typeof o.fim === "string" ? o.fim.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim)) return null;
  const tipo = o.tipo !== undefined ? resolveAusenciaTipo(o.tipo) : DETALHE_SERVICO_AUSENCIA_TIPO_DEFAULT;
  return { inicio, fim, tipo };
}

function normalizeFeriasByMonth(raw: unknown): DetalheServicoFeriasPorMes {
  if (!raw || typeof raw !== "object") return {};
  const out: DetalheServicoFeriasPorMes = {};
  for (const [monthKey, monthVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!monthVal || typeof monthVal !== "object") continue;
    const inner: Record<string, DetalheServicoFeriasPeriodo[]> = {};
    for (const [motorKey, periods] of Object.entries(monthVal as Record<string, unknown>)) {
      if (!Array.isArray(periods)) continue;
      const list: DetalheServicoFeriasPeriodo[] = [];
      for (const p of periods) {
        const np = normalizeFeriasPeriodo(p);
        if (np) list.push(np);
        if (list.length >= 3) break;
      }
      if (list.length > 0) inner[motorKey] = list;
    }
    if (Object.keys(inner).length > 0) out[monthKey] = inner;
  }
  return out;
}

function normalizeColumnGrayMap(raw: unknown): Record<string, Record<string, boolean>> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, Record<string, boolean>> = {};
  for (const [monthKey, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const inner: Record<string, boolean> = {};
    for (const [k, b] of Object.entries(v as Record<string, unknown>)) {
      if (b === true) inner[k] = true;
    }
    if (Object.keys(inner).length > 0) out[monthKey] = inner;
  }
  return out;
}

function normalizePortraitByMonth(
  raw: unknown,
): Record<string, Record<string, DetalheServicoPortraitRow>> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, Record<string, DetalheServicoPortraitRow>> = {};
  for (const [monthKey, monthVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!monthVal || typeof monthVal !== "object") continue;
    const monthRows: Record<string, DetalheServicoPortraitRow> = {};
    for (const [isoDate, rowVal] of Object.entries(monthVal as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) continue;
      if (!rowVal || typeof rowVal !== "object") continue;
      const rowObj = rowVal as Record<string, unknown>;
      monthRows[isoDate] = {
        motorista1: typeof rowObj.motorista1 === "string" ? rowObj.motorista1 : "",
        motorista2: typeof rowObj.motorista2 === "string" ? rowObj.motorista2 : "",
        retem: typeof rowObj.retem === "string" ? rowObj.retem : "",
      };
    }
    if (Object.keys(monthRows).length > 0) out[monthKey] = monthRows;
  }
  return out;
}

function normalizeServicoSubstituicoesByDay(
  raw: unknown,
): Record<string, DetalheServicoSubstituicaoDia[]> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, DetalheServicoSubstituicaoDia[]> = {};
  for (const [iso, listRaw] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    if (!Array.isArray(listRaw)) continue;
    const list: DetalheServicoSubstituicaoDia[] = [];
    for (const item of listRaw) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const fromMotorista = typeof o.fromMotorista === "string" ? o.fromMotorista.trim() : "";
      const toMotorista = typeof o.toMotorista === "string" ? o.toMotorista.trim() : "";
      if (!fromMotorista || !toMotorista) continue;
      list.push({ fromMotorista, toMotorista });
    }
    if (list.length > 0) out[iso] = list;
  }
  return out;
}

/** Normaliza payload vindo do Firestore ou de JSON local. */
export function normalizeDetalheServicoBundle(raw: unknown): DetalheServicoBundle {
  if (!raw || typeof raw !== "object") return emptyDetalheServicoBundle();
  const o = raw as Record<string, unknown>;
  const sheets: Record<string, DetalheServicoSheetSnapshot> = {};
  if (o.sheets && typeof o.sheets === "object") {
    for (const [k, v] of Object.entries(o.sheets as Record<string, unknown>)) {
      const s = normalizeSheet(v);
      if (s) sheets[k] = s;
    }
  }
  const rodapes: Record<string, DetalheServicoRodapeAssinatura> = {};
  if (o.rodapes && typeof o.rodapes === "object") {
    for (const [k, v] of Object.entries(o.rodapes as Record<string, unknown>)) {
      rodapes[k] = normalizeRodape(v);
    }
  }
  const columnGrayByMonth = normalizeColumnGrayMap(o.columnGrayByMonth);
  const feriasByMonth = migrateFeriasByMonthKeys(normalizeFeriasByMonth(o.feriasByMonth));
  const portraitByMonth = normalizePortraitByMonth(o.portraitByMonth);
  const servicoSubstituicoesByDay = normalizeServicoSubstituicoesByDay(o.servicoSubstituicoesByDay);
  const originalSheetBeforeFirstXByMonth: Record<string, DetalheServicoSheetSnapshot> = {};
  if (o.originalSheetBeforeFirstXByMonth && typeof o.originalSheetBeforeFirstXByMonth === "object") {
    for (const [k, v] of Object.entries(o.originalSheetBeforeFirstXByMonth as Record<string, unknown>)) {
      const s = normalizeSheet(v);
      if (s) originalSheetBeforeFirstXByMonth[k] = s;
    }
  }
  return {
    version: 1,
    sheets,
    rodapes,
    columnGrayByMonth,
    feriasByMonth,
    portraitByMonth,
    ...(Object.keys(servicoSubstituicoesByDay).length > 0 ? { servicoSubstituicoesByDay } : {}),
    ...(Object.keys(originalSheetBeforeFirstXByMonth).length > 0
      ? { originalSheetBeforeFirstXByMonth }
      : {}),
  };
}

function rodapeHasContent(r: DetalheServicoRodapeAssinatura): boolean {
  return (
    r.nome.trim().length > 0 ||
    r.postoGraduacao.trim().length > 0 ||
    r.funcao.trim().length > 0
  );
}

export function isDetalheServicoBundleEmpty(b: DetalheServicoBundle): boolean {
  if (Object.keys(b.sheets).length > 0) return false;
  if (Object.values(b.rodapes).some(rodapeHasContent)) return false;
  if (Object.keys(b.columnGrayByMonth).some((k) => Object.keys(b.columnGrayByMonth[k] ?? {}).length > 0)) {
    return false;
  }
  if (Object.keys(b.feriasByMonth ?? {}).some((k) => Object.keys(b.feriasByMonth[k] ?? {}).length > 0)) {
    return false;
  }
  if (Object.keys(b.portraitByMonth ?? {}).some((k) => Object.keys(b.portraitByMonth?.[k] ?? {}).length > 0)) {
    return false;
  }
  return true;
}

function migrateLegacyLocalStorageToBundle(): DetalheServicoBundle | null {
  if (isFirebaseOnlyOnlineActive()) return null;
  if (typeof localStorage === "undefined") return null;
  const sheets: Record<string, DetalheServicoSheetSnapshot> = {};
  const rodapes: Record<string, DetalheServicoRodapeAssinatura> = {};
  let found = false;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (key.startsWith(LEGACY_SHEET_PREFIX)) {
      found = true;
      const monthKey = key.slice(LEGACY_SHEET_PREFIX.length);
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const p = JSON.parse(raw) as unknown;
        const s = normalizeSheet(p);
        if (s) sheets[monthKey] = s;
      } catch {
        /* ignore */
      }
    }
    if (key.startsWith(LEGACY_RODAPE_PREFIX)) {
      found = true;
      const monthKey = key.slice(LEGACY_RODAPE_PREFIX.length);
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const p = JSON.parse(raw) as unknown;
        rodapes[monthKey] = normalizeRodape(p);
      } catch {
        /* ignore */
      }
    }
  }
  if (!found) return null;
  return { version: 1, sheets, rodapes, columnGrayByMonth: {}, feriasByMonth: {}, portraitByMonth: {} };
}

function clearLegacyLocalStorageKeys(bundleKey: string): void {
  if (isFirebaseOnlyOnlineActive()) return;
  try {
    localStorage.removeItem(bundleKey);
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith(LEGACY_SHEET_PREFIX) || key.startsWith(LEGACY_RODAPE_PREFIX)) {
        toRemove.push(key);
      }
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

export async function loadDetalheServicoBundleFromIdb(): Promise<DetalheServicoBundle> {
  const fromIdb = await idbGetJson<unknown>(IDB_KEY, { allowWhenFirebaseOnlyOnline: true });
  if (fromIdb && typeof fromIdb === "object") {
    return normalizeDetalheServicoBundle(fromIdb);
  }
  if (isFirebaseOnlyOnlineActive()) {
    return emptyDetalheServicoBundle();
  }
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(LEGACY_BUNDLE_LS_KEY);
      if (raw) {
        const p = JSON.parse(raw) as unknown;
        const b = normalizeDetalheServicoBundle(p);
        await idbSetJson(IDB_KEY, b, { allowWhenFirebaseOnlyOnline: true });
        localStorage.removeItem(LEGACY_BUNDLE_LS_KEY);
        return b;
      }
    }
  } catch {
    /* ignore */
  }
  const migrated = migrateLegacyLocalStorageToBundle();
  if (migrated && !isDetalheServicoBundleEmpty(migrated)) {
    await idbSetJson(IDB_KEY, migrated, { allowWhenFirebaseOnlyOnline: true });
    clearLegacyLocalStorageKeys(LEGACY_BUNDLE_LS_KEY);
    return migrated;
  }
  return emptyDetalheServicoBundle();
}

export async function saveDetalheServicoBundleToIdb(bundle: DetalheServicoBundle): Promise<void> {
  await idbSetJson(IDB_KEY, bundle, { allowWhenFirebaseOnlyOnline: true });
}

const KEY_MOTORISTA = "motorista";

export function canonicalizeMotoristaPostoName(value: string): string {
  const t = value.trim();
  if (!t) return t;
  const up = t.toUpperCase();
  if (up === "SG GODINHO" || up === "1°SG GODINHO") return "1°SG Godinho";
  if (up === "SG THIAGO" || up === "SG THIAGO LOPES" || up === "2°SG THIAGO LOPES") {
    return "2°SG Thiago Lopes";
  }
  if (up === "SG GERSON" || up === "SG GERSON ROCHA" || up === "2°SG GERSON ROCHA") {
    return "2°SG Gerson Rocha";
  }
  if (up === "SG SILVA MARTINS" || up === "3°SG SILVA MARTINS") return "3°SG Silva Martins";
  if (up === "SG PACHECO" || up === "3°SG PACHECO") return "3°SG Pacheco";
  if (up === "SG CATROLI" || up === "3°SG CATROLI") return "3°SG Catroli";
  if (up === "SG FERNANDO" || up === "3°SG FERNANDO") return "3°SG Fernando";
  if (up === "SG RM1 CORDEIRO" || up === "2°SG RM1 CORDEIRO") return "2°SG RM1 Cordeiro";
  if (up === "SG RM1 DANIEL GOMES" || up === "2°SG RM1 DANIEL GOMES") {
    return "2°SG RM1 Daniel Gomes";
  }
  return t;
}

/** Chave estável para Programação de Ausência ↔ grelha (após canonicalize do posto). */
export function normalizeDetalheMotoristaKey(value: string): string {
  return canonicalizeMotoristaPostoName(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

function normalizeDetalheMotoristaKeyRaw(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

/** Períodos de ausência do motorista (aceita chave canónica ou legado). */
export function lookupFeriasPeriodsForMotorista(
  feriasForMonth: Record<string, DetalheServicoFeriasPeriodo[]> | undefined,
  motoristaDisplay: string,
): DetalheServicoFeriasPeriodo[] | undefined {
  if (!feriasForMonth) return undefined;
  const canonical = normalizeDetalheMotoristaKey(motoristaDisplay);
  if (feriasForMonth[canonical]?.length) return feriasForMonth[canonical];
  const raw = normalizeDetalheMotoristaKeyRaw(motoristaDisplay);
  if (raw && raw !== canonical && feriasForMonth[raw]?.length) return feriasForMonth[raw];
  return feriasForMonth[canonical] ?? feriasForMonth[raw];
}

function mergeFeriasPeriodLists(
  a: DetalheServicoFeriasPeriodo[],
  b: DetalheServicoFeriasPeriodo[],
): DetalheServicoFeriasPeriodo[] {
  const out: DetalheServicoFeriasPeriodo[] = [];
  const seen = new Set<string>();
  for (const p of [...a, ...b]) {
    const tipo = resolveAusenciaTipo(p.tipo);
    const fp = `${p.inicio}|${p.fim}|${tipo}`;
    if (seen.has(fp)) continue;
    seen.add(fp);
    out.push({ inicio: p.inicio, fim: p.fim, tipo });
    if (out.length >= 3) break;
  }
  return out;
}

/** Reindexa `feriasByMonth` para chaves canónicas (evita perder períodos após rename de posto). */
export function migrateFeriasByMonthKeys(feriasByMonth: DetalheServicoFeriasPorMes): DetalheServicoFeriasPorMes {
  const out: DetalheServicoFeriasPorMes = {};
  let changed = false;
  for (const [monthKey, byMotor] of Object.entries(feriasByMonth ?? {})) {
    const next: Record<string, DetalheServicoFeriasPeriodo[]> = {};
    for (const [motorKey, periods] of Object.entries(byMotor ?? {})) {
      const canonical = normalizeDetalheMotoristaKey(motorKey) || normalizeDetalheMotoristaKeyRaw(motorKey);
      if (!canonical) continue;
      if (canonical !== motorKey) changed = true;
      next[canonical] = mergeFeriasPeriodLists(next[canonical] ?? [], periods);
    }
    if (Object.keys(next).length > 0) out[monthKey] = next;
  }
  return changed ? out : feriasByMonth;
}

/** Normaliza grafias de motoristas no bundle (grelha e modo retrato). */
export function migrateDetalheServicoBundleMotoristaNames(bundle: DetalheServicoBundle): DetalheServicoBundle {
  let changed = false;
  const nextSheets: DetalheServicoBundle["sheets"] = {};
  for (const [month, sheet] of Object.entries(bundle.sheets)) {
    const nextCells: Record<string, Record<string, string>> = {};
    for (const rowId of sheet.rows) {
      const row = { ...(sheet.cells[rowId] ?? {}) };
      if (typeof row[KEY_MOTORISTA] === "string") {
        const canonical = canonicalizeMotoristaPostoName(row[KEY_MOTORISTA] ?? "");
        if (canonical !== row[KEY_MOTORISTA]) {
          row[KEY_MOTORISTA] = canonical;
          changed = true;
        }
      }
      nextCells[rowId] = row;
    }
    nextSheets[month] = { rows: [...sheet.rows], cells: nextCells };
  }

  const portraitByMonth = bundle.portraitByMonth ?? {};
  const nextPortraitByMonth: NonNullable<DetalheServicoBundle["portraitByMonth"]> = {};
  for (const [month, monthRows] of Object.entries(portraitByMonth)) {
    const nextMonthRows: Record<string, DetalheServicoPortraitRow> = {};
    for (const [isoDate, row] of Object.entries(monthRows)) {
      const motorista1 = canonicalizeMotoristaPostoName(row.motorista1 ?? "");
      const motorista2 = canonicalizeMotoristaPostoName(row.motorista2 ?? "");
      const retem = canonicalizeMotoristaPostoName(row.retem ?? "");
      if (
        motorista1 !== (row.motorista1 ?? "") ||
        motorista2 !== (row.motorista2 ?? "") ||
        retem !== (row.retem ?? "")
      ) {
        changed = true;
      }
      nextMonthRows[isoDate] = { motorista1, motorista2, retem };
    }
    nextPortraitByMonth[month] = nextMonthRows;
  }

  if (!changed) {
    const migratedFerias = migrateFeriasByMonthKeys(bundle.feriasByMonth ?? {});
    if (migratedFerias === bundle.feriasByMonth) return bundle;
    return { ...bundle, version: 1, feriasByMonth: migratedFerias };
  }
  return {
    ...bundle,
    version: 1,
    sheets: nextSheets,
    portraitByMonth: nextPortraitByMonth,
    feriasByMonth: migrateFeriasByMonthKeys(bundle.feriasByMonth ?? {}),
  };
}
