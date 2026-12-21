import {
  AlertTriangle,
  Building2,
  ClipboardList,
  Droplets,
  GripVertical,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useAvisos } from "../context/avisos-context";
import { useAppTab } from "../context/app-tab-context";
import { useNovaOcorrenciaAvisos } from "../context/nova-ocorrencia-avisos-context";
import { useCatalogItems } from "../context/catalog-items-context";
import { useDepartures } from "../context/departures-context";
import {
  getLatestPersistedRdvIsoDateForOperationalSnapshot,
  getRdvPlacasNaOficinaComObservacaoForDate,
  getRdvPlacasPorSituacaoComObservacaoForDate,
  getRdvPlacasPorSituacaoForDate,
  RDV_STORAGE_EVENT,
} from "../lib/relatorioDiarioViaturasStorage";
import { getCurrentDatePtBr, isDepartureDateSameLocalDay } from "../lib/dateFormat";
import {
  buildResumoPassagensUltimosDias,
  type PassagemChecklistPessoa,
} from "../lib/passagemServico";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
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

/** Placas da vistoria (últimos 3 dias) — tamanho de referência. */
const homeVistoriaPlacaBadgeClass =
  "inline-block shrink-0 rounded-md border border-red-600/90 bg-red-500 px-1.5 py-0.5 text-[0.85em] font-semibold leading-none text-white shadow-sm";

/** Mesmo tamanho das placas de vistoria; estilo neutro para oficina / destacadas. */
const homeFrotaPlacaBadgeClass =
  "inline-block shrink-0 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-1.5 py-0.5 font-mono text-[0.85em] font-semibold leading-none text-[hsl(var(--foreground))] shadow-sm";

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

/** dd/mm — compacto para a tabela de passagem na home. */
function formatIsoDatePtBrDayMonth(iso: string): string {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}`;
}

function isoDateFromDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function passagemCheckStatusClass(status: PassagemChecklistPessoa["pStatus"]): string {
  if (status === "ok") return "is-done";
  if (status === "ressalva") return "is-ressalva";
  if (status === "pendente") return "is-pending";
  return "is-na";
}

function passagemCheckStatusLabel(kind: "P" | "R", status: PassagemChecklistPessoa["pStatus"]): string {
  if (status === "ok") return kind === "P" ? "passagem confirmada" : "recebimento confirmado";
  if (status === "ressalva") return "recebido com ressalva (serviço não passado)";
  if (status === "pendente") return kind === "P" ? "passagem pendente" : "recebimento pendente";
  return kind === "P" ? "passagem não se aplica" : "recebimento não se aplica";
}

function PassagemChecklistNomes({
  pessoas,
  emptyLabel,
}: {
  pessoas: readonly PassagemChecklistPessoa[];
  emptyLabel: string;
}) {
  if (pessoas.length === 0) {
    return <span className="home-passagem-empty">{emptyLabel}</span>;
  }
  return (
    <ul className="home-passagem-checklist">
      {pessoas.map((p) => {
        const tip = [
          p.motorista,
          p.rStatus === "ok"
            ? "Recebimento: sim"
            : p.rStatus === "ressalva"
              ? "Recebimento: com ressalva (serviço não passado)"
              : p.rStatus === "pendente"
              ? "Recebimento: pendente"
              : "Recebimento: —",
          p.pStatus === "ok"
            ? "Passagem: sim"
            : p.pStatus === "pendente"
              ? "Passagem: pendente"
              : "Passagem: —",
        ].join(" · ");
        return (
          <li key={p.motorista} className="home-passagem-checklist-item" title={tip}>
            <span className="home-passagem-checks">
              <span
                className={cn(
                  "home-passagem-check home-passagem-check--recebimento",
                  passagemCheckStatusClass(p.rStatus),
                )}
                aria-label={`${p.motorista}: ${passagemCheckStatusLabel("R", p.rStatus)}`}
                title="R — Recebimento"
              >
                <span className="home-passagem-check-letter" aria-hidden>
                  R
                </span>
              </span>
              <span
                className={cn(
                  "home-passagem-check home-passagem-check--passagem",
                  passagemCheckStatusClass(p.pStatus),
                )}
                aria-label={`${p.motorista}: ${passagemCheckStatusLabel("P", p.pStatus)}`}
                title="P — Passagem"
              >
                <span className="home-passagem-check-letter" aria-hidden>
                  P
                </span>
              </span>
            </span>
            <span className="home-passagem-name">{p.motorista}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function Dashboard({ mapaOleo }: { mapaOleo: Record<string, TrocaOleoRegistro> }) {
  const { setActiveTab, requestFleetManutencoesTab, requestFleetOcorrenciasTab, requestAvisosFainasGeraisOpen } =
    useAppTab();
  const { pendentes } = useNovaOcorrenciaAvisos();
  const [novaOcorrenciaModalOpen, setNovaOcorrenciaModalOpen] = useState(false);
  const { items } = useCatalogItems();
  const { departures } = useDepartures();
  const { items: unlinkedOccurrenceItems } = useUnlinkedOccurrences();
  /** Na home não entram saídas canceladas (mantêm-se nas listas por tipo). */
  const departuresAtivas = useMemo(
    () => departures.filter((d) => d.cancelada !== true),
    [departures],
  );
  const { fainasLinhas, alarmesDiarios, notificacaoVistoriaAtivo, notificacaoVistoriaHora } = useAvisos();
  const placasCatalogo = useMemo(
    () => viaturasCatalogoUnicas(items.viaturasAdministrativas, items.ambulancias),
    [items.viaturasAdministrativas, items.ambulancias],
  );
  /**
   * Card da home: só viaturas com KM excedido (mesma regra da coluna «KM Excedido»
   * em Manutenções). Não inclui alerta só por tempo de uso. KM atual = maior KM
   * chegada nas saídas (igual à aba Manutenções).
   */
  const linhasOleoCardPorKm = useMemo(() => {
    return placasCatalogo
      .map((placa) => {
        const kmAtual = maiorKmChegadaPorViatura(departures, placa);
        const st = statusTrocaOleo(kmAtual, getRegistroTrocaOleo(mapaOleo, placa));
        return { placa, st, kmAtual };
      })
      .filter(({ st }) => st.temRegistro && st.porKm)
      .sort((a, b) => {
        const excesso = (row: { kmAtual: number | null; st: typeof a.st }) =>
          row.kmAtual !== null && row.st.kmLimite !== null
            ? row.kmAtual - row.st.kmLimite
            : 0;
        const d = excesso(b) - excesso(a);
        if (d !== 0) return d;
        return a.placa.localeCompare(b.placa, "pt-BR");
      });
  }, [placasCatalogo, departures, mapaOleo]);
  /** Atualiza saídas administrativas, alarmes e atraso quando o relógio avança (30s para o card de alarme aproximar-se do minuto configurado). */
  const [rdvOficinaTick, setRdvOficinaTick] = useState(0);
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
                                    <span className="whitespace-nowrap tabular-nums">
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
                                          className={homeVistoriaPlacaBadgeClass}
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
                  <CardContent className={cn(homeFleetFollowContentClass, "gap-2 overflow-hidden pt-2")}>
                    {showOficinaDestacadas ? (
                      <div className="home-dashboard-fleet-body home-passagem-meta shrink-0 space-y-2.5 overflow-visible pr-0.5">
                        {placasNaOficina.length > 0 ? (
                          <section className="home-passagem-meta-block space-y-1.5">
                            <p className={cn(homeCardTitleClass, homeFleetCardTitleClass, "home-passagem-section-title")}>
                              VTR na Oficina
                            </p>
                            <ul className="flex flex-wrap items-center gap-1">
                              {placasNaOficina.map(({ placa, observacao }) => {
                                const tip = observacao.trim();
                                return (
                                  <li key={`fleet-of-${placa}`}>
                                    <span
                                      title={tip || undefined}
                                      className={cn(homeFrotaPlacaBadgeClass, tip && "cursor-help")}
                                    >
                                      {placa}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          </section>
                        ) : null}
                        {placasDestacadasRdv.length > 0 ? (
                          <section className="home-passagem-meta-block space-y-1.5">
                            <p className={cn(homeCardTitleClass, homeFleetCardTitleClass, "home-passagem-section-title")}>
                              Destacadas
                            </p>
                            <ul className="flex flex-wrap items-center gap-1">
                              {placasDestacadasRdv.map((placa) => (
                                <li key={`fleet-dest-${placa}`}>
                                  <span className={homeFrotaPlacaBadgeClass}>{placa}</span>
                                </li>
                              ))}
                            </ul>
                          </section>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="home-passagem-panel min-h-0 flex-1 overflow-hidden">
                      <p className={cn(homeCardTitleClass, homeFleetCardTitleClass, "home-passagem-section-title mb-1.5 shrink-0")}>
                        Passagens de Serviço
                      </p>
                      <div className="home-passagem-table-wrap min-h-0 flex-1">
                        <div className="home-passagem-cols-head" aria-hidden>
                          <span>Saiu</span>
                          <span>Entrou</span>
                        </div>
                        <div className="home-passagem-days">
                          {resumoPassagensUltimos3Dias.map((dia) => (
                            <section key={dia.isoDe} className="home-passagem-day">
                              <header
                                className="home-passagem-periodo"
                                title={`${dia.labelDe} → ${dia.labelPara}`}
                              >
                                {formatIsoDatePtBrDayMonth(dia.isoDe)}
                                <span className="home-passagem-periodo-arrow" aria-hidden>
                                  →
                                </span>
                                {formatIsoDatePtBrDayMonth(dia.isoPara)}
                              </header>
                              <div className="home-passagem-day-cols">
                                <div className="home-passagem-day-col">
                                  <PassagemChecklistNomes pessoas={dia.saem} emptyLabel="—" />
                                </div>
                                <div className="home-passagem-day-col">
                                  <PassagemChecklistNomes pessoas={dia.entram} emptyLabel="—" />
                                </div>
                              </div>
                            </section>
                          ))}
                        </div>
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

        {pendentes.length > 0 ? (
          <div className="flex w-full flex-col gap-2" aria-label="Alertas de novas ocorrências">
            {pendentes.map((a) => (
              <button
                key={a.id}
                type="button"
                className={cn(
                  "home-nova-ocorrencia-blink group w-full rounded-2xl border px-4 py-3.5 text-left transition-[transform,filter] duration-200 hover:brightness-[1.03] active:scale-[0.995]",
                  departuresTableShadowClass,
                )}
                onClick={() => setNovaOcorrenciaModalOpen(true)}
                aria-label={`Nova ocorrência: ${a.description}`}
              >
                <span className="flex items-start gap-3">
                  <span
                    className="home-nova-ocorrencia-blink-icon mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                    aria-hidden
                  >
                    <AlertTriangle className="h-4.5 w-4.5 h-[1.15rem] w-[1.15rem]" />
                  </span>
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="home-nova-ocorrencia-blink-label text-[11px] font-semibold uppercase tracking-[0.14em]">
                        Nova ocorrência
                      </span>
                      {a.placa ? (
                        <span className="home-nova-ocorrencia-blink-meta inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide">
                          {a.placa}
                        </span>
                      ) : null}
                    </span>
                    <span className="home-nova-ocorrencia-blink-text block text-[0.95rem] font-medium leading-snug tracking-[-0.01em] line-clamp-3 whitespace-pre-wrap">
                      {a.description}
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {novaOcorrenciaModalOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="home-nova-ocorrencia-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setNovaOcorrenciaModalOpen(false);
          }}
        >
          <Card className="w-full max-w-lg border-amber-500/30 shadow-2xl">
            <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[hsl(var(--border))]">
              <CardTitle id="home-nova-ocorrencia-title" className="text-lg">
                Novas ocorrências
              </CardTitle>
              <Button type="button" variant="ghost" size="sm" onClick={() => setNovaOcorrenciaModalOpen(false)}>
                Fechar
              </Button>
            </CardHeader>
            <CardContent className="max-h-[min(70vh,28rem)] space-y-2 overflow-y-auto p-4">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                Os avisos só param de piscar na aba <strong>Ocorrências</strong> (Frota e Pessoal), ao
                aceitar na coluna Ações — fica a inicial de quem aceitou.
              </p>
              {pendentes.length === 0 ? (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">Nenhuma ocorrência pendente.</p>
              ) : (
                <ul className="space-y-2">
                  {pendentes.map((a) => (
                    <li
                      key={a.id}
                      className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5"
                    >
                      <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Nova ocorrência</p>
                      <p className="mt-1 text-sm text-[hsl(var(--foreground))] whitespace-pre-wrap">
                        {a.description}
                      </p>
                      {a.placa ? (
                        <p className="mt-1 font-mono text-xs text-[hsl(var(--muted-foreground))]">{a.placa}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              <div className="pt-2">
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => {
                    setNovaOcorrenciaModalOpen(false);
                    requestFleetOcorrenciasTab();
                    setActiveTab("Frota e Pessoal");
                  }}
                >
                  Abrir Ocorrências
                </Button>
              </div>
            </CardContent>
          </Card>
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
