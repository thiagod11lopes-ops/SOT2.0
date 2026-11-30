import type { DetalheServicoBundle } from "./detalheServicoBundle";
import type { DetalheServicoSheetSnapshot } from "./generateDetalheServicoMotoristaPdf";

const KEY_MOTORISTA = "motorista";
const CROSSED_TOKEN_PREFIX = "__X__";

export type DetalheServicoMotoristaMarcacao = {
  motorista: string;
  /** Token «S» (Serviço) ativo na célula do dia (não riscado). */
  servico: boolean;
  /** Token «RO» (Rotina) ativo na célula do dia (não riscado). */
  rotina: boolean;
};

type DayCellToken = { token: string; crossed: boolean };

/** Mesma regra de `parseDayCellTokens` em `detalhe-servico-sheet.tsx`. */
function parseDayCellTokens(raw: string): DayCellToken[] {
  return raw
    .trim()
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const up = t.toUpperCase();
      if (up.startsWith(CROSSED_TOKEN_PREFIX)) {
        return { token: up.slice(CROSSED_TOKEN_PREFIX.length), crossed: true };
      }
      return { token: up, crossed: false };
    });
}

/**
 * Folhas onde a marcação do dia pode estar:
 * - mês civil de `isoDate`;
 * - em 1/jan, também a coluna overflow do dezembro anterior.
 */
function sheetsForIsoDate(
  bundle: DetalheServicoBundle,
  isoDate: string,
): DetalheServicoSheetSnapshot[] {
  const monthKey = isoDate.slice(0, 7);
  const out: DetalheServicoSheetSnapshot[] = [];
  const primary = bundle.sheets[monthKey];
  if (primary && Array.isArray(primary.rows)) out.push(primary);

  const jan1 = isoDate.match(/^(\d{4})-01-01$/);
  if (jan1) {
    const decKey = `${Number(jan1[1]) - 1}-12`;
    const dec = bundle.sheets[decKey];
    if (dec && Array.isArray(dec.rows) && dec !== primary) out.push(dec);
  }
  return out;
}

/**
 * Motoristas da grelha «Detalhe de Serviço» com «S» e/ou «RO» ativos no dia
 * `isoDate` (YYYY-MM-DD). Ignora tokens riscados (`__X__…`), alinhado à grelha.
 * Ordem = ordem das linhas da grelha (como o retrato Motorista 1/2).
 */
export function listMotoristasComServicoOuRotinaNoDia(
  bundle: DetalheServicoBundle,
  isoDate: string,
): DetalheServicoMotoristaMarcacao[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return [];

  const seen = new Set<string>();
  const out: DetalheServicoMotoristaMarcacao[] = [];

  for (const sheet of sheetsForIsoDate(bundle, isoDate)) {
    for (const rowId of sheet.rows) {
      const rowCells = sheet.cells[rowId] ?? {};
      const motorista = String(rowCells[KEY_MOTORISTA] ?? "").trim();
      if (!motorista) continue;
      const key = motorista.toLocaleLowerCase("pt-BR");
      if (seen.has(key)) continue;

      const raw = String(rowCells[isoDate] ?? "").trim();
      const tokens = parseDayCellTokens(raw);
      const servico = tokens.some((t) => !t.crossed && t.token === "S");
      const rotina = tokens.some((t) => !t.crossed && t.token === "RO");
      if (!servico && !rotina) continue;

      seen.add(key);
      out.push({ motorista, servico, rotina });
    }
  }
  return out;
}

/**
 * Nomes com «S» ativo no dia — mesma fonte do card «Motoristas de Serviço» na home
 * e das linhas de assinatura do PDF de Saídas de Ambulância.
 */
export function listNomesMotoristasServicoNoDia(
  bundle: DetalheServicoBundle,
  isoDate: string,
): string[] {
  return listMotoristasComServicoOuRotinaNoDia(bundle, isoDate)
    .filter((m) => m.servico)
    .map((m) => m.motorista.trim())
    .filter(Boolean);
}
