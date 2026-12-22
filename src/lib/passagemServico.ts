import type { DetalheServicoBundle } from "./detalheServicoBundle";
import { listNomesMotoristasServicoNoDia } from "./detalheServicoDayMarkers";
import {
  addDaysPtBr,
  getCurrentDatePtBr,
  isoDateToPtBr,
  normalizeLegacyDateToPtBr,
  parseIsoDateToDate,
  ptBrToIsoDate,
} from "./dateFormat";
import { normalizeDriverKey } from "./vistoriaInspectionShared";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

function formatIsoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysIso(iso: string, delta: number): string {
  const d = parseIsoDateToDate(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + delta);
  return formatIsoLocal(d);
}

/** Prefixo gravado no texto da ocorrência desvinculada de passagem de serviço. */
export const PASSAGEM_SERVICO_TEXTO_PREFIX = "[Passagem de serviço";

/** Prefixo da passagem «Não passada» (criada quando se recebe o serviço sem ninguém ter passado). */
const PASSAGEM_NAO_PASSADA_PREFIX = "[Passagem de serviço — Não passada";

export function isPassagemNaoPassadaTexto(texto: string): boolean {
  return texto.trim().startsWith(PASSAGEM_NAO_PASSADA_PREFIX);
}

/** Texto da passagem «Não passada» (sem motorista; não conta como passagem de ninguém). */
export function buildPassagemNaoPassadaTexto(dataDePtBr: string, dataParaPtBr: string): string {
  return (
    `${PASSAGEM_NAO_PASSADA_PREFIX} — ${dataDePtBr.trim()} → ${dataParaPtBr.trim()}]\n` +
    "O serviço não foi passado pelo(s) motorista(s) do plantão anterior. " +
    "O recebimento foi registado com a ressalva de que o serviço não foi passado."
  );
}

export const PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO =
  "Passo o serviço sem anormalidades e sem ocorrências a registrar. O celular de serviço encontra-se operacional, com carga adequada e apto ao emprego. As viaturas sob minha responsabilidade foram vistoriadas e permanecem em condições de emprego, conforme a escala e as determinações vigentes.";

/** Título do campo no modal de recebimento. */
export const PASSAGEM_OBSERVACOES_AO_RECEBER_TITULO = "Observações ao receber o serviço";

/** Título legado (textos antigos) — ainda reconhecido ao limpar/extrair blocos. */
export const PASSAGEM_OBSERVACOES_SERVICO_TITULO_LEGADO = "Observações do serviço";

/** Título na passagem do dia seguinte e no PDF: «Observações do serviço do dia (dd/mm/aaaa)». */
export function tituloObservacoesServicoDoDia(dataDiaPtBr: string): string {
  const d = normalizeLegacyDateToPtBr(dataDiaPtBr.trim()) || dataDiaPtBr.trim();
  return `Observações do serviço do dia (${d})`;
}

/** Regex do bloco de observações (título novo, legado ou com data). */
const BLOCO_OBSERVACOES_SERVICO_RE =
  /(?:\n\s*)?Observações do serviço(?:\s+do dia\s*\([^)]*\))?[\s\S]*$/i;

export type ObservacaoRecebimentoPassagem = {
  motorista: string;
  observacao: string;
};

/** Remove um bloco de observações do serviço eventualmente já presente no texto. */
export function stripBlocoObservacoesServico(texto: string): string {
  return texto.replace(BLOCO_OBSERVACOES_SERVICO_RE, "").trimEnd();
}

/** Formata observações do recebimento anterior para a passagem / PDF. */
export function formatBlocoObservacoesServico(
  observacoes: readonly ObservacaoRecebimentoPassagem[],
  dataDiaPtBr: string,
): string {
  const valid = observacoes
    .map((o) => ({
      motorista: o.motorista.trim(),
      observacao: o.observacao.trim(),
    }))
    .filter((o) => o.observacao.length > 0);
  if (valid.length === 0) return "";
  const body = valid
    .map((o) => {
      const lista = o.motorista ? `— ${o.motorista} —\n` : "";
      return `${lista}${o.observacao}`;
    })
    .join("\n\n");
  return `${tituloObservacoesServicoDoDia(dataDiaPtBr)}\n${body}`;
}

/**
 * Observações registadas no recebimento das passagens do dia anterior a `dataDePtBr`
 * (seguem na passagem / PDF do dia «De» atual).
 */
export function listObservacoesRecebimentoDiaAnterior(
  items: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
): { observacoes: ObservacaoRecebimentoPassagem[]; dataDiaAnteriorPtBr: string | null } {
  const de = normalizeLegacyDateToPtBr(dataDePtBr.trim());
  if (!de) return { observacoes: [], dataDiaAnteriorPtBr: null };
  const deAnterior = addDaysPtBr(de, -1);
  if (!deAnterior) return { observacoes: [], dataDiaAnteriorPtBr: null };
  const passagens = listPassagensServicoDoDia(items, deAnterior);
  const out: ObservacaoRecebimentoPassagem[] = [];
  const seen = new Set<string>();
  for (const p of passagens) {
    for (const r of p.rubricasRecebimento ?? []) {
      const observacao = (r.observacao ?? "").trim();
      if (!observacao) continue;
      const motorista = (r.motorista ?? "").trim();
      const key = `${normalizeDriverKey(motorista)}::${observacao}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ motorista, observacao });
    }
  }
  return { observacoes: out, dataDiaAnteriorPtBr: deAnterior };
}

/** Junta o texto da passagem com o bloco de observações do recebimento do dia anterior. */
export function mergeTextoPassagemComObservacoesAnteriores(
  textoPassagem: string,
  items: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
): string {
  const base = stripBlocoObservacoesServico(textoPassagem.trim());
  const { observacoes, dataDiaAnteriorPtBr } = listObservacoesRecebimentoDiaAnterior(
    items,
    dataDePtBr,
  );
  if (!dataDiaAnteriorPtBr) return base;
  const bloco = formatBlocoObservacoesServico(observacoes, dataDiaAnteriorPtBr);
  if (!bloco) return base;
  if (!base) return bloco;
  return `${base}\n\n${bloco}`;
}

export type PassagemPapelEscala = "sair" | "entrar" | "ambos" | "nenhum";

export function isPassagemServicoTexto(texto: string): boolean {
  return /^\s*\[Passagem de serviço/i.test(texto.trim());
}

/** Remove o prefixo `[Passagem de serviço — …]` para exibição no PDF. */
export function passagemServicoCorpoTexto(texto: string): string {
  return texto.replace(/^\s*\[Passagem de serviço[^\]]*\]\s*/i, "").trim();
}

/**
 * Passagens de serviço já registadas para o dia `dataSaidaPtBr` (dd/mm/aaaa),
 * tipo Ambulância — a data gravada é o dia «De» (PDF + assinaturas).
 */
export function listPassagensServicoDoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataSaidaPtBr: string,
): UnlinkedDepartureOccurrence[] {
  const d = normalizeLegacyDateToPtBr(dataSaidaPtBr.trim());
  if (!d) return [];
  return items.filter(
    (i) =>
      i.tipo === "Ambulância" &&
      normalizeLegacyDateToPtBr(i.dataSaida) === d &&
      isPassagemServicoTexto(i.texto),
  );
}

/**
 * Passagens do dia De atribuídas a um motorista (uma por pessoa no plantão).
 * Compara com {@link normalizeDriverKey}.
 */
export function listPassagensServicoDoMotoristaNoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataSaidaPtBr: string,
  motoristaNome: string,
): UnlinkedDepartureOccurrence[] {
  const key = normalizeDriverKey(motoristaNome);
  if (!key) return [];
  return listPassagensServicoDoDia(items, dataSaidaPtBr).filter(
    (p) => normalizeDriverKey(p.motorista ?? "") === key,
  );
}

function motoristaTemServicoNoDia(
  bundle: DetalheServicoBundle | null | undefined,
  motoristaNome: string,
  isoDate: string,
): boolean {
  if (!bundle || !isoDate) return false;
  const key = normalizeDriverKey(motoristaNome);
  if (!key) return false;
  return listNomesMotoristasServicoNoDia(bundle, isoDate).some(
    (nome) => normalizeDriverKey(nome) === key,
  );
}

/**
 * Papel do motorista na passagem De→Para:
 * - sair: «S» no dia De (passa o serviço)
 * - entrar: «S» no dia Para (recebe o serviço)
 */
export function resolvePassagemPapelEscala(
  bundle: DetalheServicoBundle | null | undefined,
  motoristaNome: string,
  dataDePtBr: string,
  dataParaPtBr: string,
): PassagemPapelEscala {
  const nome = motoristaNome.trim();
  if (!nome) return "nenhum";
  const isoDe = ptBrToIsoDate(dataDePtBr.trim());
  const isoPara = ptBrToIsoDate(dataParaPtBr.trim());
  const saindo = motoristaTemServicoNoDia(bundle, nome, isoDe);
  const entrando = motoristaTemServicoNoDia(bundle, nome, isoPara);
  if (saindo && entrando) return "ambos";
  if (saindo) return "sair";
  if (entrando) return "entrar";
  return "nenhum";
}

export function motoristaJaConfirmouRecebimento(
  passagem: UnlinkedDepartureOccurrence,
  motoristaNome: string,
): boolean {
  const key = normalizeDriverKey(motoristaNome);
  if (!key) return false;
  return (passagem.rubricasRecebimento ?? []).some((r) => normalizeDriverKey(r.motorista) === key);
}

/** True se o motorista já confirmou recebimento em alguma passagem do dia De. */
/** True se o motorista recebeu o serviço do dia De com a ressalva «serviço não passado». */
export function motoristaRecebeuComRessalvaNoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
  motoristaNome: string,
): boolean {
  const key = normalizeDriverKey(motoristaNome);
  if (!key) return false;
  return listPassagensServicoDoDia(items, dataDePtBr).some((p) =>
    (p.rubricasRecebimento ?? []).some(
      (r) => r.semPassagem === true && normalizeDriverKey(r.motorista) === key,
    ),
  );
}

/** Motoristas com «S» no dia De que ainda não registaram a passagem. */
export function listMotoristasPassagemPendente(
  bundle: DetalheServicoBundle | null | undefined,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
): string[] {
  const de = normalizeLegacyDateToPtBr(dataDePtBr.trim());
  if (!de) return [];
  const isoDe = ptBrToIsoDate(de);
  const saemNomes = bundle && isoDe ? listNomesMotoristasServicoNoDia(bundle, isoDe) : [];
  if (saemNomes.length === 0) return [];
  const { keys: passouKeys } = keysMotoristasQuePassaram(listPassagensServicoDoDia(unlinkedItems, de));
  return saemNomes.filter((n) => !passouKeys.has(normalizeDriverKey(n)));
}

export function motoristaJaConfirmouRecebimentoNoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataSaidaPtBr: string,
  motoristaNome: string,
): boolean {
  return listPassagensServicoDoDia(items, dataSaidaPtBr).some((p) =>
    motoristaJaConfirmouRecebimento(p, motoristaNome),
  );
}

function formatListaNomesPt(nomes: readonly string[]): string {
  const limpos = nomes.map((n) => n.trim()).filter(Boolean);
  if (limpos.length === 0) return "";
  if (limpos.length === 1) return limpos[0]!;
  if (limpos.length === 2) return `${limpos[0]} e ${limpos[1]}`;
  return `${limpos.slice(0, -1).join(", ")} e ${limpos[limpos.length - 1]}`;
}

/**
 * Texto mostrado no recebimento: se várias passagens tiverem o mesmo corpo
 * (ex.: texto padrão sem ocorrência), mostra uma vez com os nomes; se forem
 * diferentes, lista cada bloco.
 */
/**
 * Rubricas digitais do dia De: quem passou (`passam`) e quem recebeu (`recebem`),
 * chave = {@link normalizeDriverKey}.
 */
export function mapRubricasPassagemRecebimentoDoDia(
  items: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
): {
  passam: Map<string, string>;
  recebem: Map<string, string>;
  /** Chaves de quem recebeu com a ressalva «serviço não passado». */
  recebemSemPassagem: Set<string>;
} {
  const passam = new Map<string, string>();
  const recebem = new Map<string, string>();
  const recebemSemPassagem = new Set<string>();
  for (const p of listPassagensServicoDoDia(items, dataDePtBr)) {
    const quemPassou = normalizeDriverKey(p.motorista ?? "");
    const rubPassou = (p.rubrica ?? "").trim();
    if (quemPassou && rubPassou) passam.set(quemPassou, rubPassou);
    for (const r of p.rubricasRecebimento ?? []) {
      const quemRecebeu = normalizeDriverKey(r.motorista);
      const rubRecebeu = (r.rubrica ?? "").trim();
      if (quemRecebeu && rubRecebeu) recebem.set(quemRecebeu, rubRecebeu);
      if (quemRecebeu && r.semPassagem === true) recebemSemPassagem.add(quemRecebeu);
    }
  }
  return { passam, recebem, recebemSemPassagem };
}

export function formatTextosPassagensParaRecebimento(
  passagens: readonly UnlinkedDepartureOccurrence[],
): string {
  type Grupo = { corpo: string; nomes: string[] };
  const grupos: Grupo[] = [];
  for (const p of passagens) {
    const corpo = (passagemServicoCorpoTexto(p.texto) || p.texto.trim()).trim();
    if (!corpo) continue;
    const quem = (p.motorista ?? "").trim();
    const existente = grupos.find((g) => g.corpo === corpo);
    if (existente) {
      if (quem && !existente.nomes.includes(quem)) existente.nomes.push(quem);
    } else {
      grupos.push({ corpo, nomes: quem ? [quem] : [] });
    }
  }
  return grupos
    .map((g) => {
      const lista = formatListaNomesPt(g.nomes);
      return lista ? `— ${lista} —\n${g.corpo}` : g.corpo;
    })
    .join("\n\n");
}

/** Mensagem exibida quando o motorista que entra tenta registar sem passagem do plantão anterior. */
export function mensagemBloqueioPassagemServicoPendente(
  motoristasPlantaoAnterior: readonly string[] = [],
): string {
  const lista = formatListaNomesPt(motoristasPlantaoAnterior);
  if (lista) {
    return (
      `Sistema bloqueado. A passagem de serviço do plantão anterior ainda não foi registada por ${lista}. ` +
      `Entre em contacto com o(s) motorista(s) responsável(eis) para concluir a passagem ou, se for o motorista que entra, ` +
      `receba o serviço com ressalva (opção de passagem/recebimento de serviço) para liberar o acesso aos registos.`
    );
  }
  return (
    "Sistema bloqueado. A passagem de serviço do plantão anterior ainda não foi registada. " +
    "Entre em contacto com o(s) motorista(s) responsável(eis) pela saída do dia anterior para concluir a passagem ou, " +
    "se for o motorista que entra, receba o serviço com ressalva (opção de passagem/recebimento de serviço) para liberar o acesso aos registos."
  );
}

export type BloqueioPassagemRegistro = {
  blocked: boolean;
  message: string;
  /** Motoristas com «S» no dia De (plantão que deveria passar o serviço). */
  motoristasPlantaoAnterior: string[];
};

/**
 * True quando a passagem do dia «De» está completa: todos os motoristas com «S»
 * nesse dia constam como quem passou. Sem escala no dia De → true (nada a exigir).
 * Passagem legada sem nome NÃO completa o plantão se houver motoristas na escala.
 */
export function isPassagemServicoDiaCompleta(
  bundle: DetalheServicoBundle | null | undefined,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
  dataDePtBr: string,
): boolean {
  const de = normalizeLegacyDateToPtBr(dataDePtBr.trim());
  if (!de) return true;
  return listMotoristasPassagemPendente(bundle, unlinkedItems, de).length === 0;
}

/**
 * Checklist P/R (selos verdes) só conta a partir deste dia «De» (inclusive).
 * Plantão 30/11→01/12 ainda não vale; o primeiro definitivo é 01/12→02/12.
 */
export const PASSAGEM_CHECKLIST_VIGENCIA_DESDE_ISO_DE = "2026-12-01";

/** True quando o plantão De→Para já está na vigência definitiva do checklist P/R. */
export function isPassagemChecklistVigente(isoDe: string): boolean {
  const de = isoDe.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de)) return false;
  return de >= PASSAGEM_CHECKLIST_VIGENCIA_DESDE_ISO_DE;
}

/**
 * Bloqueio de edição de saídas de ambulância por passagem pendente
 * só a partir desta data (inclusive). Até 01/12/2026 a edição fica livre.
 * Saídas administrativas nunca entram neste bloqueio (o caller deve filtrar o tipo).
 */
export const BLOQUEIO_EDICAO_SAIDAS_POR_PASSAGEM_DESDE_ISO = "2026-12-02";

/**
 * Interruptor do bloqueio. Desligado: ninguém é bloqueado; a passagem e o
 * recebimento (inclusive com ressalva) continuam a ser registados no sistema.
 */
export const BLOQUEIO_EDICAO_SAIDAS_POR_PASSAGEM_HABILITADO = false;

/** True quando a data do dia «Para» (dia das saídas) já está no regime de bloqueio. */
export function isBloqueioEdicaoSaidasPorPassagemAtivo(dataParaPtBr: string): boolean {
  // Bloqueio desativado: a passagem/recebimento fica apenas registada; todos podem editar.
  if (!BLOQUEIO_EDICAO_SAIDAS_POR_PASSAGEM_HABILITADO) return false;
  const iso = ptBrToIsoDate(normalizeLegacyDateToPtBr(dataParaPtBr.trim()));
  if (!iso) return false;
  return iso >= BLOQUEIO_EDICAO_SAIDAS_POR_PASSAGEM_DESDE_ISO;
}

/**
 * Indica se a edição de saídas de ambulância do dia atual deve ser bloqueada
 * enquanto a passagem do plantão anterior (dia De = ontem) não estiver completa.
 * Só a partir de 02/12/2026. Não se aplica a administrativas, vistoria,
 * ocorrências, login nem à passagem de serviço (sempre permitida).
 */
export function resolveBloqueioRegistroPorPassagemPendente(
  bundle: DetalheServicoBundle | null | undefined,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
  motoristaNome: string,
  dataParaPtBr: string = getCurrentDatePtBr(),
): BloqueioPassagemRegistro {
  const livre: BloqueioPassagemRegistro = {
    blocked: false,
    message: "",
    motoristasPlantaoAnterior: [],
  };
  const para = dataParaPtBr.trim();
  if (!para) return livre;
  if (!isBloqueioEdicaoSaidasPorPassagemAtivo(para)) return livre;

  const de = addDaysPtBr(para, -1);
  if (isPassagemServicoDiaCompleta(bundle, unlinkedItems, de)) return livre;
  // Recebeu o serviço com ressalva (serviço não passado): fica liberado.
  if (motoristaRecebeuComRessalvaNoDia(unlinkedItems, de, motoristaNome)) return livre;

  const isoDe = ptBrToIsoDate(de);
  const motoristasPlantaoAnterior = bundle && isoDe ? listNomesMotoristasServicoNoDia(bundle, isoDe) : [];
  return {
    blocked: true,
    message: mensagemBloqueioPassagemServicoPendente(motoristasPlantaoAnterior),
    motoristasPlantaoAnterior,
  };
}

/** Se houver bloqueio, mostra o alerta e devolve `true`. */
export function alertIfRegistroBloqueadoPorPassagemPendente(
  bundle: DetalheServicoBundle | null | undefined,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
  motoristaNome: string,
  dataParaPtBr?: string,
): boolean {
  const r = resolveBloqueioRegistroPorPassagemPendente(
    bundle,
    unlinkedItems,
    motoristaNome,
    dataParaPtBr,
  );
  if (!r.blocked) return false;
  if (typeof window !== "undefined") window.alert(r.message);
  return true;
}

/**
 * Visual do selo P/R na home: ok=verde, pendente=vermelho, na=branco,
 * ressalva=laranja (recebeu o serviço sem que tivesse sido passado).
 */
export type PassagemCheckVisual = "ok" | "pendente" | "na" | "ressalva";

export type PassagemChecklistPessoa = {
  motorista: string;
  /** Confirmou passagem. */
  passou: boolean;
  /** Confirmou recebimento. */
  recebeu: boolean;
  /** Selo «P»: ok / pendente / não se aplica. */
  pStatus: PassagemCheckVisual;
  /** Selo «R»: ok / pendente / não se aplica. */
  rStatus: PassagemCheckVisual;
};

export type SituacaoPassagemDia =
  | "sem_escala"
  | "ninguem_passou"
  | "passagem_parcial"
  | "aguardando_recebimento"
  | "recebimento_parcial"
  | "completo";

export type PassagemDiaResumo = {
  isoDe: string;
  isoPara: string;
  labelDe: string;
  labelPara: string;
  saem: PassagemChecklistPessoa[];
  entram: PassagemChecklistPessoa[];
  situacao: SituacaoPassagemDia;
  situacaoLabel: string;
};

function keysMotoristasQuePassaram(
  passagens: readonly UnlinkedDepartureOccurrence[],
): { keys: Set<string>; legadoSemNome: boolean } {
  const keys = new Set<string>();
  let legadoSemNome = false;
  for (const p of passagens) {
    const nome = (p.motorista ?? "").trim();
    if (nome) keys.add(normalizeDriverKey(nome));
    else if ((p.rubrica ?? "").trim() || (p.texto ?? "").trim()) legadoSemNome = true;
  }
  return { keys, legadoSemNome };
}

function keysMotoristasQueReceberam(
  passagens: readonly UnlinkedDepartureOccurrence[],
): { keys: Set<string>; comRessalva: Set<string> } {
  const keys = new Set<string>();
  const comRessalva = new Set<string>();
  for (const p of passagens) {
    for (const r of p.rubricasRecebimento ?? []) {
      const nome = (r.motorista ?? "").trim();
      const rubrica = (r.rubrica ?? "").trim();
      // Aceita PNG embutido ou referência externa (passagem_rubrica_ref:…).
      if (!nome || !rubrica) continue;
      const key = normalizeDriverKey(nome);
      keys.add(key);
      if (r.semPassagem === true) comRessalva.add(key);
    }
  }
  return { keys, comRessalva };
}

function situacaoPassagemDia(
  saem: readonly PassagemChecklistPessoa[],
  entram: readonly PassagemChecklistPessoa[],
): { situacao: SituacaoPassagemDia; situacaoLabel: string } {
  if (saem.length === 0 && entram.length === 0) {
    return { situacao: "sem_escala", situacaoLabel: "Sem escala" };
  }
  const nPassou = saem.filter((p) => p.passou).length;
  const nRecebeu = entram.filter((p) => p.recebeu).length;
  const todosPassaram = saem.length > 0 && nPassou === saem.length;
  const todosReceberam = entram.length > 0 && nRecebeu === entram.length;

  if (nPassou === 0) {
    return { situacao: "ninguem_passou", situacaoLabel: "Sem passagem" };
  }
  if (!todosPassaram) {
    return {
      situacao: "passagem_parcial",
      situacaoLabel: `Saiu ${nPassou}/${saem.length}`,
    };
  }
  if (entram.length === 0) {
    return { situacao: "aguardando_recebimento", situacaoLabel: "Passagem OK" };
  }
  if (nRecebeu === 0) {
    return { situacao: "aguardando_recebimento", situacaoLabel: "Aguarda receb." };
  }
  if (!todosReceberam) {
    return {
      situacao: "recebimento_parcial",
      situacaoLabel: `Entrou ${nRecebeu}/${entram.length}`,
    };
  }
  return { situacao: "completo", situacaoLabel: "Completo" };
}

/**
 * Resumo dos últimos `dias` períodos De→Para (ontem e dias anteriores),
 * com checklist por motorista que sai / entra.
 */
export function buildResumoPassagensUltimosDias(
  bundle: DetalheServicoBundle | null | undefined,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
  dias = 3,
  agora: Date = new Date(),
): PassagemDiaResumo[] {
  const isoHoje = formatIsoLocal(agora);
  const out: PassagemDiaResumo[] = [];
  for (let i = 1; i <= dias; i++) {
    const isoDe = addDaysIso(isoHoje, -i);
    const isoPara = addDaysIso(isoDe, 1);
    const ptDe = isoDateToPtBr(isoDe);
    const saemNomes = bundle ? listNomesMotoristasServicoNoDia(bundle, isoDe) : [];
    const entramNomes = bundle ? listNomesMotoristasServicoNoDia(bundle, isoPara) : [];
    const vigente = isPassagemChecklistVigente(isoDe);
    const passagens = vigente ? listPassagensServicoDoDia(unlinkedItems, ptDe) : [];
    const { keys: passouKeys } = keysMotoristasQuePassaram(passagens);
    const { keys: recebeuKeys, comRessalva: ressalvaKeys } = keysMotoristasQueReceberam(passagens);
    /**
     * «P» só para quem sai (dia De); «R» só para quem entra (dia Para).
     * O outro selo fica «na» (fundo branco). Pendente = vermelho; ok = verde.
     * Antes de 01/12/2026 (De) os registos não contam — tudo fica pendente.
     */
    const saem: PassagemChecklistPessoa[] = saemNomes.map((motorista) => {
      const key = normalizeDriverKey(motorista);
      const passou = vigente && passouKeys.has(key);
      return {
        motorista,
        passou,
        recebeu: false,
        pStatus: passou ? "ok" : "pendente",
        rStatus: "na",
      };
    });
    // Completo só se todos os «S» do dia De passaram (legado sem nome não basta).
    const passagemCompleta = saem.length === 0 ? true : saem.every((p) => p.passou);
    const entram: PassagemChecklistPessoa[] = entramNomes.map((motorista) => {
      const key = normalizeDriverKey(motorista);
      const comRessalva = vigente && ressalvaKeys.has(key);
      // Recebimento só conta com passagem completa, ou com a ressalva «serviço não passado».
      const recebeu = vigente && recebeuKeys.has(key) && (passagemCompleta || comRessalva);
      return {
        motorista,
        passou: false,
        recebeu,
        pStatus: "na",
        rStatus: recebeu ? (comRessalva ? "ressalva" : "ok") : "pendente",
      };
    });
    const { situacao, situacaoLabel } = situacaoPassagemDia(saem, entram);
    out.push({
      isoDe,
      isoPara,
      labelDe: ptDe,
      labelPara: isoDateToPtBr(isoPara),
      saem,
      entram,
      situacao,
      situacaoLabel,
    });
  }
  return out;
}
