import type { DetalheServicoBundle } from "./detalheServicoBundle";
import { listNomesMotoristasServicoNoDia } from "./detalheServicoDayMarkers";
import { isoDateToPtBr, normalizeLegacyDateToPtBr, ptBrToIsoDate } from "./dateFormat";
import { isAfterVistoriaDeadline } from "./mobileMotoristaPendencias";
import {
  isPassagemChecklistVigente,
  isPassagemNaoPassadaTexto,
  isPassagemServicoTexto,
  listPassagensServicoDoDia,
  passagemServicoCorpoTexto,
  stripBlocoObservacoesServico,
} from "./passagemServico";
import {
  inspectionContaComoVistoriaDoDia,
  nomesMotoristaVistoriaEquivalentes,
  normalizeDriverKey,
  resolveViaturasParaMotoristaEscalaNoDia,
  type VistoriaAssignment,
  type VistoriaInspection,
} from "./vistoriaInspectionShared";
import type { DepartureRecord } from "../types/departure";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

/** Limite de dias por relatório (evita períodos gigantes por engano). */
export const RELATORIO_SERVICO_MAX_DIAS = 400;

export type RelatorioPassagemAlteracao = {
  dataDe: string;
  dataPara: string;
  motorista: string;
  texto: string;
};

export type RelatorioFaltaPassagem = {
  dataDe: string;
  dataPara: string;
  motorista: string;
  /** «passar»: tinha «S» no dia De e não passou; «receber»: tinha «S» no dia Para e não recebeu. */
  tipo: "passar" | "receber";
};

export type RelatorioRecebidoComRessalva = {
  dataDe: string;
  dataPara: string;
  motorista: string;
};

export type RelatorioOcorrencia = {
  data: string;
  origem: "Saída" | "Avulsa";
  tipo: string;
  viatura: string;
  motorista: string;
  texto: string;
};

export type RelatorioFaltaVistoria = {
  data: string;
  motorista: string;
  placas: string[];
};

export type RelatorioResumoMotorista = {
  motorista: string;
  naoPassou: number;
  naoRecebeu: number;
  recebeuComRessalva: number;
  diasSemVistoria: number;
  viaturasSemVistoria: number;
};

export type RelatorioServicoDados = {
  inicioPtBr: string;
  fimPtBr: string;
  geradoEmPtBr: string;
  alteracoes: RelatorioPassagemAlteracao[];
  ocorrencias: RelatorioOcorrencia[];
  faltasPassagem: RelatorioFaltaPassagem[];
  recebidosComRessalva: RelatorioRecebidoComRessalva[];
  faltasVistoria: RelatorioFaltaVistoria[];
  resumoPorMotorista: RelatorioResumoMotorista[];
  totais: {
    passagensRegistadas: number;
    alteracoes: number;
    ocorrencias: number;
    naoPassou: number;
    naoRecebeu: number;
    recebeuComRessalva: number;
    vistoriasPendentes: number;
    viaturasSemVistoria: number;
  };
};

function isoFromDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIso(iso: string): Date | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function addDaysIso(iso: string, delta: number): string {
  const d = parseIso(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + delta);
  return isoFromDate(d);
}

/** Lista os dias ISO de `inicio` a `fim` (inclusive). Vazio se inválido ou fora do limite. */
export function listIsoDaysInRange(inicioIso: string, fimIso: string): string[] {
  const a = parseIso(inicioIso);
  const b = parseIso(fimIso);
  if (!a || !b || a.getTime() > b.getTime()) return [];
  const out: string[] = [];
  const cursor = new Date(a);
  while (cursor.getTime() <= b.getTime()) {
    out.push(isoFromDate(cursor));
    if (out.length > RELATORIO_SERVICO_MAX_DIAS) return [];
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

/** Primeiro e último dia (ISO) de um mês `yyyy-mm`. */
export function isoRangeForMonth(yyyyMm: string): { inicio: string; fim: string } | null {
  const m = yyyyMm.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(y, mo, 0).getDate();
  return {
    inicio: `${m[1]}-${m[2]}-01`,
    fim: `${m[1]}-${m[2]}-${String(last).padStart(2, "0")}`,
  };
}

/** Marca «Com alterações» (ou «Com ocorrência», nome antigo) no cabeçalho da passagem. */
const PASSAGEM_COM_ALTERACOES_RE = /^\s*\[Passagem de serviço\s*[—-]\s*Com (?:alterações|ocorrência)/i;

function normalizarTextoComparacao(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Texto da passagem sem o bloco automático «Observações do serviço do dia (…)»
 * (vem do recebimento anterior; não é alteração registada na passagem).
 */
function corpoAlteracaoDaPassagem(texto: string): string {
  return stripBlocoObservacoesServico(passagemServicoCorpoTexto(texto) || texto).trim();
}

function isoOfDataSaida(raw: string): string {
  const pt = normalizeLegacyDateToPtBr((raw ?? "").trim());
  return pt ? ptBrToIsoDate(pt) : "";
}

function keysPassaram(passagens: readonly UnlinkedDepartureOccurrence[]): Set<string> {
  const keys = new Set<string>();
  for (const p of passagens) {
    const nome = (p.motorista ?? "").trim();
    if (nome) keys.add(normalizeDriverKey(nome));
  }
  return keys;
}

function keysRecebimento(passagens: readonly UnlinkedDepartureOccurrence[]): {
  keys: Set<string>;
  ressalva: Map<string, string>;
} {
  const keys = new Set<string>();
  const ressalva = new Map<string, string>();
  for (const p of passagens) {
    for (const r of p.rubricasRecebimento ?? []) {
      const nome = (r.motorista ?? "").trim();
      if (!nome) continue;
      const key = normalizeDriverKey(nome);
      keys.add(key);
      if (r.semPassagem === true && !ressalva.has(key)) ressalva.set(key, nome);
    }
  }
  return { keys, ressalva };
}

export function buildRelatorioServico(args: {
  inicioIso: string;
  fimIso: string;
  bundle: DetalheServicoBundle | null | undefined;
  unlinkedItems: readonly UnlinkedDepartureOccurrence[];
  departures: readonly DepartureRecord[];
  assignments: readonly VistoriaAssignment[];
  inspections: readonly VistoriaInspection[];
  /**
   * Textos padrão da passagem (atual e de fábrica). Uma passagem cujo texto difere
   * de todos eles conta como «com alterações», mesmo sem a marca no cabeçalho.
   */
  textosPadraoPassagem?: readonly string[];
  agora?: Date;
}): RelatorioServicoDados | null {
  const dias = listIsoDaysInRange(args.inicioIso, args.fimIso);
  if (dias.length === 0) return null;
  const agora = args.agora ?? new Date();
  const hojeIso = isoFromDate(agora);
  const diasSet = new Set(dias);
  const bundle = args.bundle ?? null;
  const padroes = (args.textosPadraoPassagem ?? [])
    .map((t) => normalizarTextoComparacao(t))
    .filter(Boolean);

  const resumo = new Map<string, RelatorioResumoMotorista>();
  const resumoDe = (nome: string): RelatorioResumoMotorista => {
    const key = normalizeDriverKey(nome) || nome.trim().toLowerCase();
    let r = resumo.get(key);
    if (!r) {
      r = {
        motorista: nome.trim(),
        naoPassou: 0,
        naoRecebeu: 0,
        recebeuComRessalva: 0,
        diasSemVistoria: 0,
        viaturasSemVistoria: 0,
      };
      resumo.set(key, r);
    }
    return r;
  };

  const alteracoes: RelatorioPassagemAlteracao[] = [];
  const faltasPassagem: RelatorioFaltaPassagem[] = [];
  const recebidosComRessalva: RelatorioRecebidoComRessalva[] = [];
  let passagensRegistadas = 0;

  // Passagem De→Para: só dias «De» na vigência e já encerrados (dia «Para» anterior a hoje).
  for (const isoDe of dias) {
    if (!isPassagemChecklistVigente(isoDe)) continue;
    const isoPara = addDaysIso(isoDe, 1);
    const dataDe = isoDateToPtBr(isoDe);
    const dataPara = isoDateToPtBr(isoPara);
    const passagens = listPassagensServicoDoDia(args.unlinkedItems, dataDe);

    for (const p of passagens) {
      if (isPassagemNaoPassadaTexto(p.texto)) continue;
      passagensRegistadas += 1;
      const corpo = corpoAlteracaoDaPassagem(p.texto);
      const marcada = PASSAGEM_COM_ALTERACOES_RE.test(p.texto);
      const diferenteDoPadrao =
        padroes.length > 0 &&
        corpo.length > 0 &&
        !padroes.includes(normalizarTextoComparacao(corpo));
      if (marcada || diferenteDoPadrao) {
        alteracoes.push({
          dataDe,
          dataPara,
          motorista: (p.motorista ?? "").trim() || "—",
          texto: corpo || "—",
        });
      }
    }

    if (isoPara >= hojeIso) continue;
    if (!bundle) continue;

    const passaram = keysPassaram(passagens);
    for (const nome of listNomesMotoristasServicoNoDia(bundle, isoDe)) {
      if (passaram.has(normalizeDriverKey(nome))) continue;
      faltasPassagem.push({ dataDe, dataPara, motorista: nome, tipo: "passar" });
      resumoDe(nome).naoPassou += 1;
    }

    const { keys: receberam, ressalva } = keysRecebimento(passagens);
    for (const nome of listNomesMotoristasServicoNoDia(bundle, isoPara)) {
      const key = normalizeDriverKey(nome);
      if (!receberam.has(key)) {
        faltasPassagem.push({ dataDe, dataPara, motorista: nome, tipo: "receber" });
        resumoDe(nome).naoRecebeu += 1;
      } else if (ressalva.has(key)) {
        recebidosComRessalva.push({ dataDe, dataPara, motorista: nome });
        resumoDe(nome).recebeuComRessalva += 1;
      }
    }
  }

  // Ocorrências (saídas + avulsas), exceto as próprias passagens de serviço.
  const ocorrencias: Array<RelatorioOcorrencia & { iso: string }> = [];
  for (const d of args.departures) {
    const texto = (d.ocorrencias ?? "").trim();
    if (!texto) continue;
    const iso = isoOfDataSaida(d.dataSaida);
    if (!iso || !diasSet.has(iso)) continue;
    ocorrencias.push({
      iso,
      data: isoDateToPtBr(iso),
      origem: "Saída",
      tipo: d.tipo,
      viatura: (d.viaturas ?? "").trim() || "—",
      motorista: (d.motoristas ?? "").trim() || "—",
      texto,
    });
  }
  for (const u of args.unlinkedItems) {
    if (isPassagemServicoTexto(u.texto)) continue;
    const texto = (u.texto ?? "").trim();
    if (!texto) continue;
    const iso = isoOfDataSaida(u.dataSaida);
    if (!iso || !diasSet.has(iso)) continue;
    ocorrencias.push({
      iso,
      data: isoDateToPtBr(iso),
      origem: "Avulsa",
      tipo: u.tipo,
      viatura: (u.placa ?? "").trim() || "—",
      motorista: (u.motorista ?? "").trim() || "—",
      texto,
    });
  }
  ocorrencias.sort((a, b) => a.iso.localeCompare(b.iso));

  // Vistorias: motorista com «S» no dia que não vistoriou uma ou mais viaturas vinculadas a ele.
  const faltasVistoria: RelatorioFaltaVistoria[] = [];
  let viaturasSemVistoria = 0;
  if (bundle) {
    const porMotorista = new Map<string, string[]>();
    for (const a of args.assignments) {
      const key = normalizeDriverKey(a.motorista);
      if (!key) continue;
      const list = porMotorista.get(key) ?? [];
      list.push(a.viatura);
      porMotorista.set(key, list);
    }
    for (const iso of dias) {
      const diaEncerrado = iso < hojeIso || (iso === hojeIso && isAfterVistoriaDeadline(agora));
      if (!diaEncerrado) continue;
      const vistos = new Set<string>();
      for (const nome of listNomesMotoristasServicoNoDia(bundle, iso)) {
        const nk = normalizeDriverKey(nome);
        if (!nk || vistos.has(nk)) continue;
        vistos.add(nk);
        const esperadas = resolveViaturasParaMotoristaEscalaNoDia(
          nome,
          porMotorista,
          bundle.servicoSubstituicoesByDay?.[iso],
        );
        if (esperadas.length === 0) continue;
        const placas = esperadas.filter(
          (v) =>
            !args.inspections.some(
              (i) =>
                inspectionContaComoVistoriaDoDia(i) &&
                i.inspectionDate === iso &&
                nomesMotoristaVistoriaEquivalentes(i.motorista, nome) &&
                i.viatura.trim() === v.trim(),
            ),
        );
        if (placas.length === 0) continue;
        faltasVistoria.push({ data: isoDateToPtBr(iso), motorista: nome, placas });
        viaturasSemVistoria += placas.length;
        const r = resumoDe(nome);
        r.diasSemVistoria += 1;
        r.viaturasSemVistoria += placas.length;
      }
    }
  }

  const resumoPorMotorista = [...resumo.values()].sort(
    (a, b) => a.motorista.localeCompare(b.motorista, "pt-BR"),
  );

  return {
    inicioPtBr: isoDateToPtBr(dias[0]!),
    fimPtBr: isoDateToPtBr(dias[dias.length - 1]!),
    geradoEmPtBr: isoDateToPtBr(hojeIso),
    alteracoes,
    ocorrencias: ocorrencias.map((o) => ({
      data: o.data,
      origem: o.origem,
      tipo: o.tipo,
      viatura: o.viatura,
      motorista: o.motorista,
      texto: o.texto,
    })),
    faltasPassagem,
    recebidosComRessalva,
    faltasVistoria,
    resumoPorMotorista,
    totais: {
      passagensRegistadas,
      alteracoes: alteracoes.length,
      ocorrencias: ocorrencias.length,
      naoPassou: faltasPassagem.filter((f) => f.tipo === "passar").length,
      naoRecebeu: faltasPassagem.filter((f) => f.tipo === "receber").length,
      recebeuComRessalva: recebidosComRessalva.length,
      vistoriasPendentes: faltasVistoria.length,
      viaturasSemVistoria,
    },
  };
}
