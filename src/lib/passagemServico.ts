import type { DetalheServicoBundle } from "./detalheServicoBundle";
import { listNomesMotoristasServicoNoDia } from "./detalheServicoDayMarkers";
import {
  addDaysPtBr,
  getCurrentDatePtBr,
  normalizeLegacyDateToPtBr,
  ptBrToIsoDate,
} from "./dateFormat";
import { normalizeDriverKey } from "./vistoriaInspectionShared";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

/** Prefixo gravado no texto da ocorrência desvinculada de passagem de serviço. */
export const PASSAGEM_SERVICO_TEXTO_PREFIX = "[Passagem de serviço";

export const PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO =
  "Passo o serviço sem anormalidades e sem ocorrências a registrar. O celular de serviço encontra-se operacional, com carga adequada e apto ao emprego. As viaturas sob minha responsabilidade foram vistoriadas e permanecem em condições de emprego, conforme a escala e as determinações vigentes.";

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

function formatListaNomesPt(nomes: readonly string[]): string {
  const limpos = nomes.map((n) => n.trim()).filter(Boolean);
  if (limpos.length === 0) return "";
  if (limpos.length === 1) return limpos[0]!;
  if (limpos.length === 2) return `${limpos[0]} e ${limpos[1]}`;
  return `${limpos.slice(0, -1).join(", ")} e ${limpos[limpos.length - 1]}`;
}

/** Mensagem exibida quando o motorista que entra tenta registar sem passagem do plantão anterior. */
export function mensagemBloqueioPassagemServicoPendente(
  motoristasPlantaoAnterior: readonly string[] = [],
): string {
  const lista = formatListaNomesPt(motoristasPlantaoAnterior);
  if (lista) {
    return (
      `Sistema bloqueado. A passagem de serviço do plantão anterior ainda não foi registada por ${lista}. ` +
      `Entre em contacto com o(s) motorista(s) responsável(eis) para concluir a passagem e liberar o acesso aos registos.`
    );
  }
  return (
    "Sistema bloqueado. A passagem de serviço do plantão anterior ainda não foi registada. " +
    "Entre em contacto com o(s) motorista(s) responsável(eis) pela saída do dia anterior para concluir a passagem e liberar o acesso aos registos."
  );
}

export type BloqueioPassagemRegistro = {
  blocked: boolean;
  message: string;
  /** Motoristas com «S» no dia De (plantão que deveria passar o serviço). */
  motoristasPlantaoAnterior: string[];
};

/**
 * Bloqueia registos no mobile para motoristas que entram no dia atual
 * enquanto não existir passagem de serviço do dia De (ontem).
 * Não bloqueia quem só sai (precisam registar a passagem) nem quem está fora da escala.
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
  const nome = motoristaNome.trim();
  const para = dataParaPtBr.trim();
  if (!nome || !para) return livre;

  const de = addDaysPtBr(para, -1);
  const papel = resolvePassagemPapelEscala(bundle, nome, de, para);
  if (papel !== "entrar" && papel !== "ambos") return livre;

  const passagens = listPassagensServicoDoDia(unlinkedItems, de);
  if (passagens.length > 0) return livre;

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
