import {
  Building2,
  Check,
  ClipboardList,
  Droplets,
  GripVertical,
  Sparkles,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useAvisos } from "../context/avisos-context";
import { useAppTab } from "../context/app-tab-context";
import { useCatalogItems } from "../context/catalog-items-context";
import { useDepartures } from "../context/departures-context";
import { useLimpezaPendente } from "../context/limpeza-pendente-context";
import {
  getLatestPersistedRdvIsoDateForOperationalSnapshot,
  getRdvPlacasNaOficinaComObservacaoForDate,
  getRdvPlacasPorSituacaoComObservacaoForDate,
  getRdvPlacasPorSituacaoForDate,
  RDV_STORAGE_EVENT,
} from "../lib/relatorioDiarioViaturasStorage";
import { getCurrentDatePtBr, isDepartureDateSameLocalDay, isoDateToPtBr } from "../lib/dateFormat";
import {
  buildResumoPassagensUltimosDias,
  listPassagensServicoDoDia,
  type PassagemChecklistPessoa,
  type SituacaoPassagemDia,
} from "../lib/passagemServico";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";
import {
  buildViaturasPorMotoristaMap,
  listPendenciasVistoriaEscalaSComPlacas,
  listPendenciasVistoriaUltimosDiasAnteriores,
} from "../lib/vistoriaCalendarTint";
import { readVistoriaAssignments, readVistoriaInspections } from "../lib/vistoriaInspectionShared";
import { ensureVistoriaCloudStateSyncStarted } from "../lib/vistoriaCloudState";
import { useDetalheServico } from "../context/detalhe-servico-context";
import {
  listMotoristasComServicoOuRotinaNoDia,
  listNomesMotoristasServicoNoDia,
} from "../lib/detalheServicoDayMarkers";
import { parseHhMm } from "../lib/timeInput";
import {
  fraseProximaTrocaOleoPorKmRodados,
  rotuloViaturaPlaca,
} from "../lib/homeTickerStrings";
import type { TrocaOleoRegistro } from "../lib/oilMaintenance";
import { departuresTableShadowClass } from "../lib/uiShadows";
import {
  getRegistroTrocaOleo,
  maiorKmChegadaPorViatura,
  OLEO_ALERTA_KM_RESTANTES,
  statusTrocaOleo,
  viaturasCatalogoUnicas,
} from "../lib/oilMaintenance";
import {
  normalizeViaturaKey,
  useVistoriaProblemasMarcadosRefresh,
} from "../lib/vistoriaSituacaoVtr";
import { groupDeparturesForListDisplay, listRowFromRecord, type DepartureRecord } from "../types/departure";
import { saidaEmAndamentoHomeCard } from "../lib/homeSaidasEmAndamento";
import {
  applyHomeInoperantesOrder,
  normalizeInoperanteOrderKey,
  readHomeInoperantesOrder,
  reorderHomeInoperantesByKey,
  writeHomeInoperantesOrder,
} from "../lib/homeInoperantesOrder";
import { cn } from "../lib/utils";
import { DailyAlarmCard } from "./daily-alarm-card";
import { VistoriaNotificacaoAlarmCard } from "./vistoria-notificacao-alarm-card";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

/** Minutos desde meia-noite no fuso local (para comparar com horário da saída). */
function minutosRelogioLocal(agora: Date): number {
  return agora.getHours() * 60 + agora.getMinutes();
}

/** True quando o relógio local já chegou ou passou do horário do alarme (HH:MM) neste dia. */
function alarmeJaDisparouNesteDia(agora: Date, horaAlarme: string): boolean {
  const parsed = parseHhMm(horaAlarme);
  if (!parsed) return false;
  return minutosRelogioLocal(agora) >= parsed.h * 60 + parsed.m;
}

/**
 * Status na home: atraso (hora passou, sem KM saída) ou em andamento.
 * Com KM saída preenchido mas ainda sem finalização completa (ex.: KM chegada
 * sem hora de chegada), continua «em andamento» — evita Status «—».
 */
function statusSaidaHomeCard(
  r: DepartureRecord,
  agora: Date,
): "atraso" | "andamento" | null {
  if (saidaEmAndamentoHomeCard(r)) return "andamento";
  if (r.kmSaida.trim().length > 0) {
    const finalizadaNormal =
      r.kmChegada.trim().length > 0 && r.chegada.trim().length > 0;
    const finalizadaOficinaRubricada =
      r.ficouNaOficina === true && r.rubrica.trim().length > 0;
    if (!finalizadaNormal && !finalizadaOficinaRubricada) return "andamento";
    return null;
  }
  const agoraMin = minutosRelogioLocal(agora);
  const k = sortKeyHoraSaida(r.horaSaida);
  if (k === Number.POSITIVE_INFINITY) return null;
  return k < agoraMin ? "atraso" : null;
}

/** Mesma aparência dos títulos das abas Saídas Administrativas / Ambulância. */
const homeCardTitleClass =
  "text-[2rem] font-bold leading-tight text-[hsl(var(--primary))] [text-shadow:0_2px_4px_rgba(0,0,0,0.45),0_4px_14px_rgba(0,0,0,0.35)]";

const homeAtrasoAndamentoCompactHeaderClass = "pb-1";
const homeAtrasoAndamentoCompactContentClass = "pt-0 pb-1";
const homeAtrasoAndamentoCompactIconWrapClass = "rounded-md bg-[hsl(var(--muted))] p-1.5";
const homeAtrasoAndamentoCompactIconClass = "h-4 w-4 text-slate-600";

/** Tabela compacta no card Saídas administrativas (home). Tamanho do texto: `.home-dashboard-departures-panel` em index.css. */
const homeCompactHeadClass =
  "min-h-7 px-1 py-0.5 font-bold leading-tight text-[hsl(var(--primary))] [text-shadow:0_1px_2px_rgba(0,0,0,0.35)]";
const homeCompactCellClass =
  "max-w-[8rem] truncate px-1 py-0.5 font-bold leading-tight text-[hsl(var(--primary))] sm:max-w-none";

/** Títulos nos cards com `.home-dashboard-fluid-card` — tamanho fluido em `index.css`. */
const homeFluidCardTitleClass =
  "home-dashboard-fluid-card-title font-bold text-[hsl(var(--primary))] [text-shadow:0_1px_2px_rgba(0,0,0,0.42),0_2px_8px_rgba(0,0,0,0.32)]";
const homeCompactCardTitleClass = "text-[1.35rem] sm:text-[1.65rem] md:text-[1.85rem]";
/** Títulos da faixa frota (Sem vistoria / Inoperantes / Óleo / Oficina): metade do compacto. */
const homeFleetCardTitleClass = "text-[20px]";
const HOME_DASHBOARD_FONT_SCALE_STORAGE_KEY = "sot-home-dashboard-font-scale-v1";

/** Textos de corpo / listas / vazios: mesma cor e peso das células. */
const homeBodyEmphasisClass = "font-bold text-[hsl(var(--primary))]";

/** Minutos desde meia-noite; inválido/vazio ordena por último (igual às abas de saídas). */
function sortKeyHoraSaida(hora: string): number {
  const parsed = parseHhMm(hora);
  if (!parsed) return Number.POSITIVE_INFINITY;
  return parsed.h * 60 + parsed.m;
}

/** Últimos 10 min (incl.) antes da hora agendada, ainda sem KM saída → alerta laranja na linha (Saídas administrativas). */
function shouldBlinkProximaSaidaRow(r: DepartureRecord, agora: Date): boolean {
  if (r.kmSaida.trim().length > 0) return false;
  const saidaMin = sortKeyHoraSaida(r.horaSaida);
  if (saidaMin === Number.POSITIVE_INFINITY) return false;
  const agoraMin = minutosRelogioLocal(agora);
  const minutosRestantes = saidaMin - agoraMin;
  return minutosRestantes >= 0 && minutosRestantes <= 10;
}

function formatIsoDatePtBrShort(iso: string): string {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function isoDateFromDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

type StatusPassagemDiaHome = "ok" | "sem_passagem" | "sem_recebimento";

function badgeClassSituacaoPassagem(situacao: SituacaoPassagemDia): string {
  switch (situacao) {
    case "completo":
      return "border-emerald-600/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300";
    case "recebimento_parcial":
    case "passagem_parcial":
      return "border-orange-500/50 bg-orange-500/10 text-orange-800 dark:text-orange-300";
    case "aguardando_recebimento":
      return "border-amber-500/45 bg-amber-500/10 text-amber-900 dark:text-amber-200";
    case "ninguem_passou":
      return "border-orange-600/70 bg-orange-500 text-white";
    case "sem_escala":
    default:
      return "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/50 text-[hsl(var(--muted-foreground))]";
  }
}

function PassagemChecklistNomes({
  pessoas,
  emptyLabel,
  feitoLabel,
  pendenteLabel,
}: {
  pessoas: readonly PassagemChecklistPessoa[];
  emptyLabel: string;
  feitoLabel: string;
  pendenteLabel: string;
}) {
  if (pessoas.length === 0) {
    return (
      <span className={cn("text-[0.75em] text-[hsl(var(--muted-foreground))]", homeBodyEmphasisClass)}>
        {emptyLabel}
      </span>
    );
  }
  return (
    <ul className="space-y-1">
      {pessoas.map((p) => (
        <li key={p.motorista} className="flex min-w-0 items-start gap-1.5">
          <span
            className={cn(
              "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border",
              p.feito
                ? "border-emerald-600/70 bg-emerald-500 text-white"
                : "border-[hsl(var(--border))] bg-[hsl(var(--background))]",
            )}
            title={p.feito ? feitoLabel : pendenteLabel}
            aria-label={`${p.motorista}: ${p.feito ? feitoLabel : pendenteLabel}`}
          >
            {p.feito ? <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden /> : null}
          </span>
          <span className={cn("min-w-0 leading-snug", homeBodyEmphasisClass)}>{p.motorista}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Dias anteriores a hoje:
 * - sem passagem → campo laranja sólido;
 * - passagem feita mas sem recebimento → só bordas laranjas.
 */
function statusPassagemServicoDiaAnterior(
  isoDia: string,
  isoHoje: string,
  unlinkedItems: readonly UnlinkedDepartureOccurrence[],
): StatusPassagemDiaHome {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDia) || isoDia >= isoHoje) return "ok";
  const ptBr = isoDateToPtBr(isoDia);
  const passagens = listPassagensServicoDoDia(unlinkedItems, ptBr);
  if (passagens.length === 0) return "sem_passagem";
  const ultima = passagens[passagens.length - 1]!;
  const temRecebimento = (ultima.rubricasRecebimento ?? []).some((r) => (r.rubrica ?? "").trim().length > 0);
  return temRecebimento ? "ok" : "sem_recebimento";
}

export function Dashboard({ mapaOleo }: { mapaOleo: Record<string, TrocaOleoRegistro> }) {
  const { setActiveTab, requestFleetManutencoesTab, requestAvisosFainasGeraisOpen } = useAppTab();
  const { items } = useCatalogItems();
  const { departures } = useDepartures();
  const { items: unlinkedOccurrenceItems } = useUnlinkedOccurrences();
  /** Na home não entram saídas canceladas (mantêm-se nas listas por tipo). */
  const departuresAtivas = useMemo(
    () => departures.filter((d) => d.cancelada !== true),
    [departures],
  );
  const { placas: placasPendenciaLimpeza, isPendente, setPendente } = useLimpezaPendente();
  const { fainasLinhas, alarmesDiarios, notificacaoVistoriaAtivo, notificacaoVistoriaHora } = useAvisos();
  const placasCatalogo = useMemo(
    () => viaturasCatalogoUnicas(items.viaturasAdministrativas, items.ambulancias),
    [items.viaturasAdministrativas, items.ambulancias],
  );
  /** Card da home: só alerta por quilometragem (não por tempo de uso). */
  const linhasOleoCardPorKm = useMemo(() => {
    return placasCatalogo
      .map((placa) => {
        const kmAtual = maiorKmChegadaPorViatura(departuresAtivas, placa);
        const st = statusTrocaOleo(kmAtual, getRegistroTrocaOleo(mapaOleo, placa));
        return { placa, st };
      })
      .filter(({ st }) => st.temRegistro && st.kmRestantes !== null && st.kmRestantes < OLEO_ALERTA_KM_RESTANTES)
      .sort((a, b) => a.placa.localeCompare(b.placa, "pt-BR"));
  }, [placasCatalogo, departuresAtivas, mapaOleo]);
  /** Atualiza saídas administrativas, alarmes e atraso quando o relógio avança (30s para o card de alarme aproximar-se do minuto configurado). */
  const [rdvOficinaTick, setRdvOficinaTick] = useState(0);
  const [limpezaModalOpen, setLimpezaModalOpen] = useState(false);
  const [dashboardFontScale, setDashboardFontScale] = useState(() => {
    if (typeof window === "undefined") return 1;
    const raw = window.localStorage.getItem(HOME_DASHBOARD_FONT_SCALE_STORAGE_KEY);
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 1;
    return Math.min(2, Math.max(0.7, parsed));
  });
  const [vistoriaEscalaDataTick, setVistoriaEscalaDataTick] = useState(0);

  const { bundle: detalheServicoBundle } = useDetalheServico();
  const { viaturasComProblema, porViatura } = useVistoriaProblemasMarcadosRefresh();
  const [vistoriaProblemaModalKey, setVistoriaProblemaModalKey] = useState<string | null>(null);

  useEffect(() => {
    const b = () => setVistoriaEscalaDataTick((t) => t + 1);
    window.addEventListener("sot-vistoria-inspections-changed", b);
    window.addEventListener("sot-vistoria-cloud-changed", b);
    return () => {
      window.removeEventListener("sot-vistoria-inspections-changed", b);
      window.removeEventListener("sot-vistoria-cloud-changed", b);
    };
  }, []);

  function openFleetManutencoes() {
    requestFleetManutencoesTab();
    setActiveTab("Frota e Pessoal");
  }

  function openAvisosFainasGerais() {
    requestAvisosFainasGeraisOpen();
    setActiveTab("Avisos");
  }


  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(HOME_DASHBOARD_FONT_SCALE_STORAGE_KEY, String(dashboardFontScale));
  }, [dashboardFontScale]);

  useEffect(() => {
    const on = () => setRdvOficinaTick((t) => t + 1);
    window.addEventListener(RDV_STORAGE_EVENT, on);
    return () => window.removeEventListener(RDV_STORAGE_EVENT, on);
  }, []);

  /** Oficina, Inoperante e Destacada no RDV do último relatório com PDF (fallback: última data gravada). */
  void rdvOficinaTick;
  const isoRdvFrota = getLatestPersistedRdvIsoDateForOperationalSnapshot();
  const rdvFrotaHome = !isoRdvFrota
    ? {
        isoDate: null as string | null,
        oficinaComObs: [] as { placa: string; observacao: string }[],
        inoperantesComObs: [] as { placa: string; observacao: string }[],
        placasDestacadas: [] as string[],
      }
    : {
        isoDate: isoRdvFrota,
        oficinaComObs: getRdvPlacasNaOficinaComObservacaoForDate(isoRdvFrota),
        inoperantesComObs: getRdvPlacasPorSituacaoComObservacaoForDate(isoRdvFrota, "Inoperante"),
        placasDestacadas: getRdvPlacasPorSituacaoForDate(isoRdvFrota, "Destacada"),
      };

  const placasNaOficina = rdvFrotaHome.oficinaComObs;
  const placasInoperantesRdv = rdvFrotaHome.inoperantesComObs;
  const placasDestacadasRdv = rdvFrotaHome.placasDestacadas;

  const [inoperantesOrder, setInoperantesOrder] = useState<string[]>(() =>
    typeof window !== "undefined" ? readHomeInoperantesOrder() : [],
  );
  const [draggingInoperanteKey, setDraggingInoperanteKey] = useState<string | null>(null);

  const placasInoperantesOrdenadas = applyHomeInoperantesOrder(
    placasInoperantesRdv,
    inoperantesOrder,
  );

  function handleInoperanteReorder(fromPlaca: string, toPlaca: string) {
    const nextOrder = reorderHomeInoperantesByKey(
      placasInoperantesOrdenadas,
      fromPlaca,
      toPlaca,
    );
    setInoperantesOrder(nextOrder);
    writeHomeInoperantesOrder(nextOrder);
  }
  /** Mesmo instante para tabelas da home, atraso, alarmes e alerta de piscar. */
  const agoraDashboard = useMemo(() => new Date(), []);

  /** Só mostra alarmes com «Ativo» em Avisos, a partir do horário (não antes), depois de disparar. */
  const alarmesNaHome = useMemo(
    () =>
      alarmesDiarios.filter(
        (a) =>
          a.ativo &&
          a.nome.trim().length > 0 &&
          parseHhMm(a.hora) !== null &&
          alarmeJaDisparouNesteDia(agoraDashboard, a.hora),
      ),
    [alarmesDiarios, agoraDashboard],
  );

  const pendenciasVistoriaEscalaSNotif = useMemo(() => {
    void vistoriaEscalaDataTick;

    ensureVistoriaCloudStateSyncStarted();
    const isoHoje = isoDateFromDate(new Date());
    const asg = readVistoriaAssignments();
    const ins = readVistoriaInspections();
    return listPendenciasVistoriaEscalaSComPlacas(
      isoHoje,
      detalheServicoBundle,
      buildViaturasPorMotoristaMap(asg),
      ins,
    );
  }, [
    detalheServicoBundle,
    vistoriaEscalaDataTick,
  ]);

  const vistoriaNotificacaoVisivelNaHome = useMemo(() => {
    if (!notificacaoVistoriaAtivo) return false;
    if (parseHhMm(notificacaoVistoriaHora) === null) return false;
    if (!alarmeJaDisparouNesteDia(agoraDashboard, notificacaoVistoriaHora)) return false;
    return pendenciasVistoriaEscalaSNotif.length > 0;
  }, [
    notificacaoVistoriaAtivo,
    notificacaoVistoriaHora,
    agoraDashboard,
    pendenciasVistoriaEscalaSNotif,
  ]);

  /** Enquanto um alarme estiver «ativo» na home (após a hora, antes de desativar), esconde oficina/óleo/limpeza/fainas. */
  const alarmeBloqueiaSecoesOperacionais = alarmesNaHome.length > 0;

  /** Saídas administrativas do dia atual (agrupadas como nas listas). */
  const saidasAdministrativasHoje = useMemo(() => {
    const hoje = getCurrentDatePtBr();
    const raw = departuresAtivas.filter(
      (d) => d.tipo === "Administrativa" && isDepartureDateSameLocalDay(d.dataSaida, hoje),
    );
    const sorted = [...raw].sort((a, b) => {
      const ka = sortKeyHoraSaida(a.horaSaida);
      const kb = sortKeyHoraSaida(b.horaSaida);
      if (ka !== kb) return ka - kb;
      return a.id.localeCompare(b.id);
    });
    return groupDeparturesForListDisplay(sorted);
  }, [departuresAtivas]);

  const motoristasServicoRotinaHoje = useMemo(() => {
    if (!detalheServicoBundle) return { servico: [] as string[], rotina: [] as string[] };
    const isoHoje = isoDateFromDate(new Date());
    const servico = [...listNomesMotoristasServicoNoDia(detalheServicoBundle, isoHoje)].sort((a, b) =>
      a.localeCompare(b, "pt-BR"),
    );
    const marcados = listMotoristasComServicoOuRotinaNoDia(detalheServicoBundle, isoHoje);
    const rotina = [...new Set(marcados.filter((m) => m.rotina).map((m) => m.motorista.trim()).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b, "pt-BR"),
    );
    return { servico, rotina };
  }, [detalheServicoBundle]);

  /** Hoje + 3 dias anteriores: motoristas de serviço sem vistoria + placas. */
  const pendenciasVistoriaUltimos3Dias = useMemo(() => {
    void vistoriaEscalaDataTick;
    if (!detalheServicoBundle) return [];
    ensureVistoriaCloudStateSyncStarted();
    const asg = readVistoriaAssignments();
    const ins = readVistoriaInspections();
    return listPendenciasVistoriaUltimosDiasAnteriores(
      new Date(),
      4,
      detalheServicoBundle,
      buildViaturasPorMotoristaMap(asg),
      ins,
    );
  }, [detalheServicoBundle, vistoriaEscalaDataTick]);

  const hasMotoristasServicoOuRotina =
    motoristasServicoRotinaHoje.servico.length > 0 || motoristasServicoRotinaHoje.rotina.length > 0;
  const showSaidasAdministrativasHoje = saidasAdministrativasHoje.length > 0;
  const showTrocasOleoHome = linhasOleoCardPorKm.length > 0;
  const showPendenciaLimpeza = placasPendenciaLimpeza.length > 0;
  const showFainasGerais = fainasLinhas.length > 0;
  const showOficinaDestacadas =
    placasNaOficina.length > 0 || placasDestacadasRdv.length > 0;
  /** Motoristas em card de linha única no final. */
  const showMotoristasCard = hasMotoristasServicoOuRotina;
  const showSemVistoriaCard = pendenciasVistoriaUltimos3Dias.length > 0;
  /** Faixa frota: Sem vistoria | Inoperantes | Óleo | Oficina (sempre lado a lado). */
  const showInoperantesCard =
    !alarmeBloqueiaSecoesOperacionais && placasInoperantesOrdenadas.length > 0;
  const showOleoCard = !alarmeBloqueiaSecoesOperacionais && showTrocasOleoHome;
  const resumoPassagensUltimos3Dias = useMemo(
    () => buildResumoPassagensUltimosDias(detalheServicoBundle, unlinkedOccurrenceItems, 3),
    [detalheServicoBundle, unlinkedOccurrenceItems],
  );
  /** Card da faixa: oficina/limpeza e/ou tabela de passagem (substitui a imagem da ambulância). */
  const showOficinaLimpezaCard = !alarmeBloqueiaSecoesOperacionais;
  const showFleetRow =
    showSemVistoriaCard || showInoperantesCard || showOleoCard || showOficinaLimpezaCard;
  const showFainasCard = !alarmeBloqueiaSecoesOperacionais && showFainasGerais;
  /**
   * Sem vistoria define a altura da faixa (só o conteúdo).
   * Os outros cards ficam num slot relativo e o Card em absolute inset-0,
   * para não expandirem a linha e acompanharem essa altura (scroll interno).
   * Sem o card âncora, os seguidores voltam ao fluxo normal.
   */
  const homeFleetFollowSlotClass = showSemVistoriaCard
    ? "relative min-w-0 flex-1 basis-0"
    : "min-w-0 flex-1 basis-0";
  const homeFleetFollowCardClass = cn(
    showSemVistoriaCard
      ? "absolute inset-0 flex flex-col overflow-hidden"
      : "flex min-h-0 flex-col overflow-hidden",
    departuresTableShadowClass,
  );
  const homeFleetFollowContentClass = cn(
    homeAtrasoAndamentoCompactContentClass,
    "flex min-h-0 flex-1 flex-col overflow-hidden",
  );
  const homeFleetFollowBodyClass =
    "home-dashboard-fleet-body min-h-0 flex-1 space-y-2 overflow-y-auto pr-1";

  return (
    <div
      className="home-dashboard-font-controlled space-y-6"
      style={{ "--home-card-font-scale": String(dashboardFontScale) } as CSSProperties}
    >
      <section className="space-y-4">
        <Card className={cn("home-dashboard-font-control w-full", departuresTableShadowClass)}>
          <CardContent className="flex items-center gap-3 py-3">
            <label className={cn("shrink-0 text-xs font-bold text-[hsl(var(--primary))]")} htmlFor="home-font-scale">
              Fonte dos cards
            </label>
            <input
              id="home-font-scale"
              type="range"
              min={70}
              max={200}
              step={5}
              value={Math.round(dashboardFontScale * 100)}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isFinite(next)) setDashboardFontScale(next / 100);
              }}
              className="h-2 w-full cursor-pointer accent-[hsl(var(--primary))]"
              aria-label="Controlar tamanho da fonte de todos os cards da página principal"
            />
            <span className={cn("w-10 text-right text-xs font-bold text-[hsl(var(--primary))]")}>
              {Math.round(dashboardFontScale * 100)}%
            </span>
          </CardContent>
        </Card>

        {alarmesNaHome.map((a) => (
          <DailyAlarmCard key={a.id} alarm={a} />
        ))}

        {vistoriaNotificacaoVisivelNaHome ? (
          <VistoriaNotificacaoAlarmCard pendencias={pendenciasVistoriaEscalaSNotif} />
        ) : null}

        {showSaidasAdministrativasHoje ? (
          <Card className={cn("flex w-full min-w-0 flex-col", departuresTableShadowClass)}>
            <CardHeader className="flex shrink-0 flex-row items-start justify-between space-y-0 pb-2">
              <div className="min-w-0 space-y-1 pr-2">
                <CardTitle className={cn(homeCardTitleClass, homeCompactCardTitleClass)}>
                  Saídas administrativas
                </CardTitle>
              </div>
              <div className="rounded-lg bg-[hsl(var(--muted))] p-2.5">
                <Building2 className="h-5 w-5 text-slate-600" />
              </div>
            </CardHeader>
            <CardContent className="flex flex-col pt-0">
              <div className="home-dashboard-departures-panel w-full min-w-0 overflow-visible rounded-md border border-[hsl(var(--border))]">
                <Table className="table-fixed" wrapperClassName="overflow-visible">
                  <TableHeader>
                    <TableRow>
                      <TableHead className={cn("w-[18%]", homeCompactHeadClass)}>Viatura</TableHead>
                      <TableHead className={cn("w-[20%]", homeCompactHeadClass)}>Motorista</TableHead>
                      <TableHead className={cn("w-[10%] whitespace-nowrap", homeCompactHeadClass)}>
                        Saída
                      </TableHead>
                      <TableHead className={cn("w-[22%]", homeCompactHeadClass)}>Destino</TableHead>
                      <TableHead className={cn("w-[14%]", homeCompactHeadClass)}>OM</TableHead>
                      <TableHead className={cn("w-[16%]", homeCompactHeadClass)}>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {saidasAdministrativasHoje.map((group) => {
                      const r = group.primary;
                      const lr = listRowFromRecord(r);
                      const destino = group.destinoDisplay;
                      const alertaProxima = shouldBlinkProximaSaidaRow(r, agoraDashboard);
                      const status = statusSaidaHomeCard(r, agoraDashboard);
                      const finalizadaNormal =
                        r.kmSaida.trim().length > 0 &&
                        r.kmChegada.trim().length > 0 &&
                        r.chegada.trim().length > 0;
                      const finalizadaOficinaRubricada =
                        r.kmSaida.trim().length > 0 &&
                        r.ficouNaOficina === true &&
                        r.rubrica.trim().length > 0;
                      const saidaFinalizada = finalizadaNormal || finalizadaOficinaRubricada;
                      const viaturaKey = normalizeViaturaKey(lr.viatura);
                      const viaturaComProblemaMarcado =
                        lr.viatura.trim().length > 0 &&
                        lr.viatura !== "—" &&
                        viaturasComProblema.has(viaturaKey);
                      return (
                        <TableRow
                          key={group.records.map((x) => x.id).join("|")}
                          className={cn(
                            alertaProxima && "home-proxima-saida-blink",
                            saidaFinalizada && "opacity-[0.55] transition-opacity hover:opacity-[0.88]",
                          )}
                          aria-label={
                            alertaProxima
                              ? "Saída em menos de 10 minutos — registre o KM saída"
                              : undefined
                          }
                        >
                          <TableCell
                            className={cn(
                              homeCompactCellClass,
                              viaturaComProblemaMarcado &&
                                "cursor-pointer underline decoration-2 underline-offset-2 decoration-[hsl(var(--primary))]",
                            )}
                            title={lr.viatura}
                            onClick={
                              viaturaComProblemaMarcado
                                ? (e) => {
                                    e.stopPropagation();
                                    setVistoriaProblemaModalKey(viaturaKey);
                                  }
                                : undefined
                            }
                          >
                            {lr.viatura}
                          </TableCell>
                          <TableCell className={homeCompactCellClass} title={lr.motorista}>
                            {lr.motorista}
                          </TableCell>
                          <TableCell className={cn(homeCompactCellClass, "whitespace-nowrap tabular-nums")}>
                            {lr.saida}
                          </TableCell>
                          <TableCell className={homeCompactCellClass} title={destino}>
                            {destino}
                          </TableCell>
                          <TableCell className={homeCompactCellClass} title={lr.om}>
                            {lr.om}
                          </TableCell>
                          <TableCell className={cn(homeCompactCellClass, "max-w-none")}>
                            {saidaFinalizada ? (
                              <span className="inline-block rounded-md border border-slate-400/70 bg-slate-400/80 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white/90 shadow-sm">
                                Finalizada
                              </span>
                            ) : status === "atraso" ? (
                              <span className="inline-block rounded-md border border-red-600/90 bg-red-500 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white shadow-sm">
                                Atrasado
                              </span>
                            ) : status === "andamento" ? (
                              <span className="inline-block rounded-md border border-emerald-600/90 bg-emerald-500 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white shadow-sm">
                                Em andamento
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* Sem vistoria = altura natural; demais cards preenchem essa altura (scroll se passar). */}
        {showFleetRow ? (
          <div className="flex w-full min-w-0 flex-row items-stretch gap-4 overflow-x-auto">
            {showSemVistoriaCard ? (
              <Card className={cn("min-w-0 flex-1 basis-0", departuresTableShadowClass)}>
                <CardHeader
                  className={cn(
                    "flex flex-row items-start justify-between space-y-0",
                    homeAtrasoAndamentoCompactHeaderClass,
                  )}
                >
                  <div className="min-w-0 space-y-1 pr-2">
                    <CardTitle className={cn(homeCardTitleClass, homeFleetCardTitleClass)}>
                      Vistorias dos últimos 3 dias
                    </CardTitle>
                  </div>
                  <div className={homeAtrasoAndamentoCompactIconWrapClass}>
                    <ClipboardList className={homeAtrasoAndamentoCompactIconClass} />
                  </div>
                </CardHeader>
                <CardContent className={homeAtrasoAndamentoCompactContentClass}>
                  <div className="home-dashboard-fleet-body space-y-3">
                    {pendenciasVistoriaUltimos3Dias.map((dia) => {
                      const isoHoje = isoDateFromDate(new Date());
                      const statusPassagem = statusPassagemServicoDiaAnterior(
                        dia.iso,
                        isoHoje,
                        unlinkedOccurrenceItems,
                      );
                      return (
                      <div key={dia.iso} className="min-w-0">
                        <div className="home-dashboard-departures-panel overflow-visible rounded-md border border-[hsl(var(--border))]">
                          <Table wrapperClassName="overflow-visible">
                            <TableHeader>
                              <TableRow>
                                <TableHead className={cn("w-[55%]", homeCompactHeadClass)}>
                                  Motorista
                                </TableHead>
                                <TableHead className={cn("w-[45%]", homeCompactHeadClass)}>
                                  <span className="inline-flex w-full items-baseline justify-between gap-2">
                                    <span>Viaturas</span>
                                    <span
                                      className={cn(
                                        "whitespace-nowrap tabular-nums",
                                        statusPassagem === "sem_passagem" &&
                                          "inline-block shrink-0 rounded-md border border-orange-600/90 bg-orange-500 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white shadow-sm",
                                        statusPassagem === "sem_recebimento" &&
                                          "inline-block shrink-0 rounded-md border-2 border-orange-500 bg-transparent px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-orange-700 shadow-sm",
                                      )}
                                      title={
                                        statusPassagem === "sem_passagem"
                                          ? "Passagem de serviço não registada neste dia"
                                          : statusPassagem === "sem_recebimento"
                                            ? "Passagem registada — recebimento ainda pendente"
                                            : undefined
                                      }
                                    >
                                      {formatIsoDatePtBrShort(dia.iso)}
                                    </span>
                                  </span>
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {dia.pendentes.map((p) => (
                                <TableRow key={`${dia.iso}-${p.motorista}`}>
                                  <TableCell
                                    className={cn(homeCompactCellClass, "max-w-none whitespace-normal")}
                                    title={p.motorista}
                                  >
                                    {p.motorista}
                                  </TableCell>
                                  <TableCell className={cn(homeCompactCellClass, "max-w-none")}>
                                    <div className="flex flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap">
                                      {p.viaturasNaoVistoriadas.map((placa) => (
                                        <span
                                          key={`${dia.iso}-${p.motorista}-${placa}`}
                                          className="inline-block shrink-0 rounded-md border border-red-600/90 bg-red-500 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white shadow-sm"
                                          title={`${placa}: vistoria não feita`}
                                        >
                                          {placa}
                                        </span>
                                      ))}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {showInoperantesCard ? (
              <div className={homeFleetFollowSlotClass}>
                <Card className={homeFleetFollowCardClass}>
                  <CardHeader
                    className={cn(
                      "flex shrink-0 flex-row items-start justify-between space-y-0",
                      homeAtrasoAndamentoCompactHeaderClass,
                    )}
                  >
                    <CardTitle className={cn(homeCardTitleClass, homeFleetCardTitleClass)}>
                      Viaturas Inoperantes
                    </CardTitle>
                    <div className={homeAtrasoAndamentoCompactIconWrapClass}>
                      <Wrench className={homeAtrasoAndamentoCompactIconClass} />
                    </div>
                  </CardHeader>
                  <CardContent className={homeFleetFollowContentClass}>
                    <div className={homeFleetFollowBodyClass}>
                      <ul className="space-y-2" role="list" aria-label="Viaturas inoperantes — arrastar para reordenar">
                        {placasInoperantesOrdenadas.map(({ placa, observacao }) => {
                          const obs = observacao.trim();
                          const dragKey = normalizeInoperanteOrderKey(placa);
                          const isDragging = draggingInoperanteKey === dragKey;
                          return (
                            <li
                              key={`fleet-inop-${placa}`}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData("text/plain", placa);
                                e.dataTransfer.effectAllowed = "move";
                                setDraggingInoperanteKey(dragKey);
                              }}
                              onDragEnd={() => setDraggingInoperanteKey(null)}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const src = e.dataTransfer.getData("text/plain");
                                if (src) handleInoperanteReorder(src, placa);
                              }}
                              className={cn(
                                "flex cursor-grab items-start gap-2 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 px-2.5 py-2 active:cursor-grabbing",
                                isDragging && "opacity-60",
                              )}
                            >
                              <GripVertical
                                className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]"
                                aria-hidden
                              />
                              <div className="min-w-0 flex-1">
                                <p className={cn("font-mono", homeBodyEmphasisClass)}>{placa}</p>
                                <p className={cn("mt-1 leading-snug", homeBodyEmphasisClass)}>
                                  {obs || "Sem observação"}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {showOleoCard ? (
              <div className={homeFleetFollowSlotClass}>
                <Card className={homeFleetFollowCardClass}>
                  <CardHeader
                    className={cn(
                      "flex shrink-0 flex-row items-start justify-between space-y-0",
                      homeAtrasoAndamentoCompactHeaderClass,
                    )}
                  >
                    <CardTitle className={cn(homeCardTitleClass, homeFleetCardTitleClass)}>
                      Próximas Trocas de Óleo
                    </CardTitle>
                    <Button
                      type="button"
                      variant="ghost"
                      className={cn(homeAtrasoAndamentoCompactIconWrapClass, "h-auto p-1.5")}
                      onClick={openFleetManutencoes}
                      aria-label="Abrir Frota e Pessoal — trocas de óleo"
                    >
                      <Droplets className={homeAtrasoAndamentoCompactIconClass} />
                    </Button>
                  </CardHeader>
                  <CardContent className={homeFleetFollowContentClass}>
                    <div className={homeFleetFollowBodyClass}>
                      <ul className="space-y-2">
                        {linhasOleoCardPorKm.map(({ placa, st }) => (
                          <li
                            key={`fleet-oleo-km-${placa}`}
                            className="rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 px-2.5 py-2"
                          >
                            <p className={cn("font-mono", homeBodyEmphasisClass)}>
                              {rotuloViaturaPlaca(placa)}
                            </p>
                            <p className={cn("mt-1 leading-snug", homeBodyEmphasisClass)}>
                              {fraseProximaTrocaOleoPorKmRodados(st)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {showOficinaLimpezaCard ? (
              <div className={homeFleetFollowSlotClass}>
                <Card className={homeFleetFollowCardClass}>
                  <CardHeader
                    className={cn(
                      "flex shrink-0 flex-row items-start justify-between space-y-0",
                      homeAtrasoAndamentoCompactHeaderClass,
                    )}
                  >
                    <CardTitle className={cn(homeCardTitleClass, homeFleetCardTitleClass)}>
                      Passagem de serviço
                    </CardTitle>
                    <Button
                      type="button"
                      variant="ghost"
                      className={cn(homeAtrasoAndamentoCompactIconWrapClass, "h-auto p-1.5")}
                      onClick={() => setLimpezaModalOpen(true)}
                      aria-label="Marcar pendência de limpeza por viatura"
                    >
                      <Sparkles className={homeAtrasoAndamentoCompactIconClass} />
                    </Button>
                  </CardHeader>
                  <CardContent className={cn(homeFleetFollowContentClass, "gap-2 overflow-hidden")}>
                    {showOficinaDestacadas || showPendenciaLimpeza ? (
                      <div className="home-dashboard-fleet-body shrink-0 space-y-2 overflow-visible pr-1">
                        {placasNaOficina.length > 0 ? (
                          <div>
                            <p className={cn(homeFluidCardTitleClass, "mb-1.5")}>Viaturas na Oficina</p>
                            <ul className="flex flex-wrap gap-1.5">
                              {placasNaOficina.map(({ placa, observacao }) => {
                                const tip = observacao.trim();
                                return (
                                  <li
                                    key={`fleet-of-${placa}`}
                                    title={tip || undefined}
                                    className={cn(
                                      "rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-2 py-0.5 font-mono",
                                      homeBodyEmphasisClass,
                                      tip && "cursor-help",
                                    )}
                                  >
                                    {placa}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ) : null}
                        {placasDestacadasRdv.length > 0 ? (
                          <div>
                            <p className={cn(homeFluidCardTitleClass, "mb-1.5")}>Viaturas Destacadas</p>
                            <ul className="flex flex-wrap gap-1.5">
                              {placasDestacadasRdv.map((placa) => (
                                <li
                                  key={`fleet-dest-${placa}`}
                                  className={cn(
                                    "rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-2 py-0.5 font-mono",
                                    homeBodyEmphasisClass,
                                  )}
                                >
                                  {placa}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {showPendenciaLimpeza ? (
                          <div>
                            <p className={cn(homeFluidCardTitleClass, "mb-1.5")}>Pendência de limpeza</p>
                            <ul className="flex flex-wrap gap-1.5">
                              {placasPendenciaLimpeza.map((placa) => (
                                <li
                                  key={`fleet-limp-${placa}`}
                                  className={cn(
                                    "rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-2 py-0.5 font-mono",
                                    homeBodyEmphasisClass,
                                  )}
                                >
                                  {placa}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="home-dashboard-fleet-body min-h-0 flex-1 overflow-y-auto pr-0.5">
                      <p className={cn(homeFluidCardTitleClass, "mb-2")}>Últimos 3 dias</p>
                      <div className="overflow-x-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
                        <Table className="table-fixed" wrapperClassName="overflow-visible">
                          <TableHeader>
                            <TableRow className="hover:bg-transparent">
                              <TableHead className={cn("w-[22%]", homeCompactHeadClass)}>Período</TableHead>
                              <TableHead className={cn("w-[28%]", homeCompactHeadClass)}>Saiu</TableHead>
                              <TableHead className={cn("w-[28%]", homeCompactHeadClass)}>Entrou</TableHead>
                              <TableHead className={cn("w-[22%]", homeCompactHeadClass)}>Situação</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {resumoPassagensUltimos3Dias.map((dia) => (
                              <TableRow key={dia.isoDe} className="align-top">
                                <TableCell className={cn("align-top", homeBodyEmphasisClass)}>
                                  <span className="font-semibold tabular-nums text-[hsl(var(--foreground))]">
                                    {formatIsoDatePtBrShort(dia.isoDe)}
                                  </span>
                                  <span className="mt-0.5 block text-[0.7em] text-[hsl(var(--muted-foreground))]">
                                    → {formatIsoDatePtBrShort(dia.isoPara)}
                                  </span>
                                </TableCell>
                                <TableCell className="align-top">
                                  <PassagemChecklistNomes
                                    pessoas={dia.saem}
                                    emptyLabel="Sem escala"
                                    feitoLabel="Passou"
                                    pendenteLabel="Não passou"
                                  />
                                </TableCell>
                                <TableCell className="align-top">
                                  <PassagemChecklistNomes
                                    pessoas={dia.entram}
                                    emptyLabel="Sem escala"
                                    feitoLabel="Recebeu"
                                    pendenteLabel="Não recebeu"
                                  />
                                </TableCell>
                                <TableCell className="align-top">
                                  <span
                                    className={cn(
                                      "inline-flex max-w-full rounded-md border px-1.5 py-0.5 text-[0.7em] font-semibold leading-snug",
                                      badgeClassSituacaoPassagem(dia.situacao),
                                    )}
                                  >
                                    {dia.situacaoLabel}
                                  </span>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            ) : null}
          </div>
        ) : null}

        {showFainasCard ? (
          <Card className={cn("w-full", departuresTableShadowClass)}>
            <CardHeader
              className={cn(
                "flex flex-row items-start justify-between space-y-0",
                homeAtrasoAndamentoCompactHeaderClass,
              )}
            >
              <CardTitle className={cn(homeCardTitleClass, homeCompactCardTitleClass)}>
                Fainas Gerais
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                className={cn(homeAtrasoAndamentoCompactIconWrapClass, "h-auto p-1.5")}
                onClick={openAvisosFainasGerais}
                aria-label="Abrir Avisos — Fainas gerais"
              >
                <ClipboardList className={homeAtrasoAndamentoCompactIconClass} />
              </Button>
            </CardHeader>
            <CardContent className={homeAtrasoAndamentoCompactContentClass}>
              <div className="home-dashboard-fluid-card">
                <ul className="space-y-2">
                  {fainasLinhas.map((linha, i) => (
                    <li
                      key={`${i}-${linha.slice(0, 24)}`}
                      className={cn(
                        "rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-2 leading-snug",
                        homeBodyEmphasisClass,
                      )}
                    >
                      {linha}
                    </li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {showMotoristasCard ? (
          <Card className={cn("w-full", departuresTableShadowClass)}>
            <CardContent className="home-dashboard-fluid-card home-dashboard-motoristas-card relative px-4 py-3.5 pr-14 sm:px-5 sm:py-4 sm:pr-16">
              <div className="w-full min-w-0 overflow-visible text-center">
                <p className="w-full break-words text-center leading-snug [font-size:inherit]">
                  <span className={homeFluidCardTitleClass}>Motoristas de Serviço</span>
                  <span className={homeBodyEmphasisClass}>: </span>
                  <span className={homeBodyEmphasisClass}>
                    {motoristasServicoRotinaHoje.servico.length > 0
                      ? motoristasServicoRotinaHoje.servico.join(", ")
                      : "Nenhum motorista marcado hoje."}
                  </span>
                  <span className={cn(homeFluidCardTitleClass, "mx-2 sm:mx-3")} aria-hidden>
                    |
                  </span>
                  <span className={homeFluidCardTitleClass}>Motoristas de Rotina</span>
                  <span className={homeBodyEmphasisClass}>: </span>
                  <span className={homeBodyEmphasisClass}>
                    {motoristasServicoRotinaHoje.rotina.length > 0
                      ? motoristasServicoRotinaHoje.rotina.join(", ")
                      : "Nenhum motorista marcado hoje."}
                  </span>
                </p>
              </div>
              <div
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 sm:right-4"
                aria-hidden
              >
                <div className="rounded-lg bg-[hsl(var(--muted))] p-3">
                  <Users className="h-5 w-5 text-slate-600" />
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}
      </section>

      {limpezaModalOpen ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dashboard-limpeza-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLimpezaModalOpen(false);
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-xl">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[hsl(var(--border))] px-4 py-3">
              <h2
                id="dashboard-limpeza-title"
                className="text-lg font-semibold text-[hsl(var(--foreground))]"
              >
                Pendência de limpeza
              </h2>
              <Button type="button" variant="default" size="sm" onClick={() => setLimpezaModalOpen(false)}>
                Fechar
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <p className="mb-3 text-sm text-[hsl(var(--muted-foreground))]">
                Marque as viaturas que devem aparecer no card <strong>Viaturas com pendência de limpeza</strong> na
                página inicial. O mesmo estado é usado em <strong>Frota e Pessoal</strong> → Cadastrar Viatura.
              </p>
              {placasCatalogo.length === 0 ? (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">
                  Cadastre viaturas em <strong>Frota e Pessoal</strong> para listá-las aqui.
                </p>
              ) : (
                <ul className="space-y-2">
                  {placasCatalogo.map((placa) => (
                    <li
                      key={placa}
                      className="flex items-center gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.15)] px-3 py-2"
                    >
                      <input
                        id={`dashboard-limpeza-${placa}`}
                        type="checkbox"
                        checked={isPendente(placa)}
                        onChange={(e) => setPendente(placa, e.target.checked)}
                        className="h-4 w-4 shrink-0 rounded border-[hsl(var(--border))]"
                        aria-label={`Pendência de limpeza para ${placa}`}
                      />
                      <label
                        htmlFor={`dashboard-limpeza-${placa}`}
                        className="min-w-0 flex-1 cursor-pointer font-mono text-sm text-[hsl(var(--foreground))]"
                      >
                        {placa}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {vistoriaProblemaModalKey !== null ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
          <Card className="w-full max-w-lg border-[hsl(var(--primary))]/25 shadow-2xl">
            <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[hsl(var(--border))]">
              <CardTitle className="text-lg">
                Relatório Simplificado da Viatura
                {(() => {
                  const first = porViatura.get(vistoriaProblemaModalKey)?.[0];
                  return first?.viatura ? (
                    <span className="block text-sm font-bold text-[hsl(var(--muted-foreground))]">{first.viatura}</span>
                  ) : null;
                })()}
              </CardTitle>
              <Button type="button" variant="ghost" size="sm" onClick={() => setVistoriaProblemaModalKey(null)}>
                Fechar
              </Button>
            </CardHeader>
            <CardContent className="max-h-[min(70vh,28rem)] space-y-3 overflow-y-auto p-4">
              {(porViatura.get(vistoriaProblemaModalKey) ?? []).length === 0 ? (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">Nenhum item pendente para esta viatura.</p>
              ) : (
                <ul className="space-y-3">
                  {(porViatura.get(vistoriaProblemaModalKey) ?? []).map((item) => (
                    <li
                      key={`${item.inspectionId}-${item.itemKey}`}
                      className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))/0.12] p-3"
                    >
                      <p className="text-sm font-semibold text-orange-500">{item.itemLabel}</p>
                      <p className="text-xs text-[hsl(var(--muted-foreground))]">
                        Data da vistoria: {formatIsoDatePtBrShort(item.inspectionDate)}
                      </p>
                      {item.anotacao ? (
                        <p className="mt-2 text-sm font-bold text-orange-500">{item.anotacao}</p>
                      ) : (
                        <p className="mt-2 text-sm italic text-[hsl(var(--muted-foreground))]">Sem anotação escrita.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
