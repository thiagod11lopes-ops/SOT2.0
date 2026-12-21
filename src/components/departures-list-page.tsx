import { CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCatalogItems } from "../context/catalog-items-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import { useDeparturesReportEmail } from "../context/departures-report-email-context";
import { useDepartures } from "../context/departures-context";
import { useDetalheServico } from "../context/detalhe-servico-context";
import type { DepartureRecord, DepartureType } from "../types/departure";
import {
  clearDeparturesListFilterFromCadastro,
  peekDeparturesListFilterFromCadastro,
} from "../lib/departuresListFilterCadastro";
import {
  addDaysPtBr,
  formatDateToPtBr,
  getCurrentDatePtBr,
  isCompleteDatePtBr,
  normalizeLegacyDateToPtBr,
  normalizeDatePtBrWithCaret,
  parsePtBrToDate,
  ptBrToIsoDate,
  sortDatasPtBr,
} from "../lib/dateFormat";
import { listNomesMotoristasServicoNoDia } from "../lib/detalheServicoDayMarkers";
import { resolveRubricaMapToDataUrls } from "../lib/firebase/passagemRubricaFirestore";
import { mapRubricasPassagemRecebimentoDoDia } from "../lib/passagemServico";
import { parseHhMm } from "../lib/timeInput";
import { isPlausibleEmail } from "../lib/departuresReportEmail";
import {
  downloadDeparturesListPdfsInSequence,
  incluirTabelasPassagemMotoristasNoPdf,
  type DeparturesListPdfParams,
} from "../lib/generateDeparturesPdf";
import { resolveDeparturesAssinanteDisplay } from "../lib/departuresAssinanteDisplay";
import { rubricaThiagoPublicUrl } from "../lib/rubricaAssinanteThiago";
import { openGmailComposeWithDeparturesPdfList } from "../lib/sendDeparturesListPdfEmail";
import { sotFormSelectClass } from "../lib/sotFormFieldClasses";
import { cn } from "../lib/utils";
import { AssinarOpcoesModal, AssinarPeriodosCalendarModal } from "./departures-assinar-modals";
import { DepartureDeleteOrCancelModal } from "./departure-delete-or-cancel-modal";
import { DetalheServicoServicoModal } from "./detalhe-servico-servico-modal";
import { DeparturesDataTable } from "./departures-data-table";
import { Button } from "./ui/button";
import { Calendar } from "./ui/calendar";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

interface DeparturesListPageProps {
  title: string;
  filterTipo: DepartureType;
  /** Definido ao abrir a lista após cadastro (contexto), para filtrar pela data da saída. */
  initialDeparturesFilterDatePtBr?: string | null;
}

/** Minutos desde meia-noite; horário inválido/vazio ordena por último. */
function sortKeyHoraSaida(horaSaida: string): number {
  const parsed = parseHhMm(horaSaida);
  if (!parsed) return Number.POSITIVE_INFINITY;
  return parsed.h * 60 + parsed.m;
}

function normalizeDepartureTipoForMatch(tipo: string): string {
  return tipo
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function departureMatchesFilterTipo(recordTipo: string, filterTipo: DepartureType): boolean {
  const normalizedRecord = normalizeDepartureTipoForMatch(recordTipo);
  const normalizedFilter = normalizeDepartureTipoForMatch(filterTipo);
  if (normalizedRecord === normalizedFilter) return true;
  // Compatibilidade com registros legados/importados que trazem lixo no final.
  return normalizedRecord.startsWith(normalizedFilter);
}

export function DeparturesListPage({
  title,
  filterTipo,
  initialDeparturesFilterDatePtBr = null,
}: DeparturesListPageProps) {
  const { departures, removeDeparture, updateDeparture, updateDepartureKmFields, beginEditDeparture } =
    useDepartures();
  const { items: catalogItems } = useCatalogItems();
  const { email: reportEmailDest } = useDeparturesReportEmail();
  const { entriesForPdf, items: unlinkedOccurrenceItems } = useUnlinkedOccurrences();
  const { bundle: detalheServicoBundle } = useDetalheServico();
  const filterDateId = useId();
  const assinaturaSelectId = useId();
  const filterDateInputRef = useRef<HTMLInputElement>(null);
  const pendingFilterCaret = useRef<number | null>(null);
  const [filterDepartureDate, setFilterDepartureDate] = useState<string>(() => {
    const fromCadastro = peekDeparturesListFilterFromCadastro();
    if (fromCadastro) return fromCadastro;
    const init = initialDeparturesFilterDatePtBr;
    if (init && isCompleteDatePtBr(init)) return init;
    return getCurrentDatePtBr();
  });
  const [calendarOpen, setCalendarOpen] = useState(false);
  /** Mostra Imprimir / Assinar / Serviço após clicar na seta. */
  const [actionsToolbarOpen, setActionsToolbarOpen] = useState(false);
  const [assinarOpcoesModalOpen, setAssinarOpcoesModalOpen] = useState(false);
  const [assinarPeriodosCalendarioOpen, setAssinarPeriodosCalendarioOpen] = useState(false);
  /** Dias (dd/mm/aaaa) em que a assinatura da Divisão se aplica — definido no modal ou calendário. */
  const [datasAssinatura, setDatasAssinatura] = useState<string[]>([]);
  const [selectedMotoristaAssinatura, setSelectedMotoristaAssinatura] = useState("");
  /** Após OK: nome exibido na linha de assinatura abaixo da tabela. */
  const [assinaturaConfirmadaNome, setAssinaturaConfirmadaNome] = useState<string | null>(null);
  const assinaturaConfirmadaDisplay = useMemo(
    () => (assinaturaConfirmadaNome ? resolveDeparturesAssinanteDisplay(assinaturaConfirmadaNome) : null),
    [assinaturaConfirmadaNome],
  );
  const [deleteModalRecords, setDeleteModalRecords] = useState<DepartureRecord[] | null>(null);
  const [servicoModalOpen, setServicoModalOpen] = useState(false);
  /** Remove o valor one-shot após montagem (após cadastro); não força “hoje” no filtro. */
  useEffect(() => {
    clearDeparturesListFilterFromCadastro();
  }, []);

  /** Ao trocar o tipo de lista (Administrativa ↔ Ambulância), só reinicia UI auxiliar — a data fica no estado. */
  useEffect(() => {
    setActionsToolbarOpen(false);
    setAssinarOpcoesModalOpen(false);
    setAssinarPeriodosCalendarioOpen(false);
    setDatasAssinatura([]);
    setSelectedMotoristaAssinatura("");
    setAssinaturaConfirmadaNome(null);
    setServicoModalOpen(false);
  }, [filterTipo]);

  useEffect(() => {
    if (!actionsToolbarOpen) {
      setAssinarOpcoesModalOpen(false);
      setAssinarPeriodosCalendarioOpen(false);
    }
  }, [actionsToolbarOpen]);

  useLayoutEffect(() => {
    const el = filterDateInputRef.current;
    const p = pendingFilterCaret.current;
    if (el && p !== null) {
      const clamped = Math.min(Math.max(0, p), el.value.length);
      el.setSelectionRange(clamped, clamped);
    }
    pendingFilterCaret.current = null;
  }, [filterDepartureDate]);

  const selectedDate = useMemo(
    () => parsePtBrToDate(filterDepartureDate),
    [filterDepartureDate],
  );

  const rows = useMemo(() => {
    let list = departures.filter((d) => departureMatchesFilterTipo(d.tipo, filterTipo));
    if (isCompleteDatePtBr(filterDepartureDate)) {
      list = list.filter((d) => normalizeLegacyDateToPtBr(d.dataSaida) === filterDepartureDate);
    }
    list = [...list].sort((a, b) => {
      const ka = sortKeyHoraSaida(a.horaSaida);
      const kb = sortKeyHoraSaida(b.horaSaida);
      if (ka !== kb) return ka - kb;
      return a.id.localeCompare(b.id);
    });
    return list;
  }, [departures, filterTipo, filterDepartureDate]);

  /** Quantidade de saídas deste tipo na data de saída selecionada (dia completo dd/mm/aaaa). */
  const dayDepartureCount = useMemo(() => {
    if (!isCompleteDatePtBr(filterDepartureDate)) return null;
    return departures.filter(
      (d) =>
        departureMatchesFilterTipo(d.tipo, filterTipo) &&
        normalizeLegacyDateToPtBr(d.dataSaida) === filterDepartureDate,
    ).length;
  }, [departures, filterTipo, filterDepartureDate]);

  const emptyMessage = useMemo(() => {
    const ofTipo = departures.filter((d) => departureMatchesFilterTipo(d.tipo, filterTipo));
    if (ofTipo.length === 0) return "Nenhuma saída cadastrada para este tipo.";
    if (isCompleteDatePtBr(filterDepartureDate) && rows.length === 0) {
      return "Nenhum registro encontrado para a data de saída selecionada.";
    }
    return "Nenhum registro encontrado.";
  }, [departures, filterTipo, filterDepartureDate, rows.length]);

  function handleConfirmarCancelamentoLista(departureId: string, nome: string) {
    const d = departures.find((x) => x.id === departureId);
    if (!d) return;
    const { id, createdAt, ...rest } = d;
    void id;
    void createdAt;
    updateDeparture(departureId, {
      ...rest,
      cancelada: true,
      rubrica: nome.trim(),
    });
  }

  function handleConfirmarAssinatura() {
    const t = selectedMotoristaAssinatura.trim();
    if (!t) return;
    setAssinaturaConfirmadaNome(t);
  }

  function departuresRowsForDate(datePtBr: string): DepartureRecord[] {
    const list = departures.filter(
      (d) =>
        departureMatchesFilterTipo(d.tipo, filterTipo) &&
        normalizeLegacyDateToPtBr(d.dataSaida) === datePtBr,
    );
    return [...list].sort((a, b) => {
      const ka = sortKeyHoraSaida(a.horaSaida);
      const kb = sortKeyHoraSaida(b.horaSaida);
      if (ka !== kb) return ka - kb;
      return a.id.localeCompare(b.id);
    });
  }

  async function buildPdfParamsListForDatasAssinadas(): Promise<DeparturesListPdfParams[]> {
    const nome = assinaturaConfirmadaNome;
    if (!nome) return [];
    let dates = sortDatasPtBr(datasAssinatura);
    if (dates.length === 0 && isCompleteDatePtBr(filterDepartureDate)) {
      dates = [filterDepartureDate];
    }
    return Promise.all(
      dates.map(async (d) => {
        // PDF do dia «De»: saem = «S» em De; entram = «S» em Para (dia seguinte).
        // Tabelas Passam/Recebem só a partir de 01/12/2026.
        const incluirPassagemMotoristas =
          filterTipo === "Ambulância" && incluirTabelasPassagemMotoristasNoPdf(d);
        const isoDe = ptBrToIsoDate(d);
        const isoPara = isCompleteDatePtBr(d) ? ptBrToIsoDate(addDaysPtBr(d, 1)) : "";
        const motoristasQueSaem =
          incluirPassagemMotoristas && isoDe
            ? listNomesMotoristasServicoNoDia(detalheServicoBundle, isoDe)
            : undefined;
        const motoristasQueEntram =
          incluirPassagemMotoristas && isoPara
            ? listNomesMotoristasServicoNoDia(detalheServicoBundle, isoPara)
            : undefined;
        const rubricasMaps = incluirPassagemMotoristas
          ? mapRubricasPassagemRecebimentoDoDia(unlinkedOccurrenceItems, d)
          : null;
        const [passam, recebem] = await Promise.all([
          resolveRubricaMapToDataUrls(rubricasMaps?.passam),
          resolveRubricaMapToDataUrls(rubricasMaps?.recebem),
        ]);
        return {
          listTitle: title,
          tipo: filterTipo,
          filterDate: d,
          rows: departuresRowsForDate(d),
          signatures: { assinanteDivisao: nome },
          unlinkedOccurrences: entriesForPdf(d, filterTipo),
          motoristasQueSaem,
          motoristasQueEntram,
          motoristasServicoDoDia: motoristasQueSaem,
          rubricasPassamPorMotorista: passam,
          rubricasRecebemPorMotorista: recebem,
          recebemSemPassagemKeys: rubricasMaps?.recebemSemPassagem,
        };
      }),
    );
  }

  function handleAssinarDiaAtualEscolhido() {
    /** Dia civil de hoje — alinhado ao card «Motoristas de Serviço» da home. */
    const d = getCurrentDatePtBr();
    setFilterDepartureDate(d);
    setDatasAssinatura([d]);
    setAssinaturaConfirmadaNome(null);
    setSelectedMotoristaAssinatura("");
  }

  function handleConfirmarPeriodosAssinatura(datasPtBr: string[]) {
    setDatasAssinatura(sortDatasPtBr(datasPtBr));
    setAssinaturaConfirmadaNome(null);
    setSelectedMotoristaAssinatura("");
  }

  async function handleGerarPdf() {
    if (!assinaturaConfirmadaNome) {
      window.alert("Confirme a assinatura (escolha o assinante e OK) antes de gerar o PDF.");
      return;
    }
    const list = await buildPdfParamsListForDatasAssinadas();
    if (list.length === 0) {
      window.alert("Não há dias assinados. Use Assinar e conclua o fluxo (dia atual ou períodos).");
      return;
    }
    try {
      await downloadDeparturesListPdfsInSequence(list);
    } catch {
      window.alert("Não foi possível gerar o PDF. Tente novamente.");
    }
  }

  async function handleEnviarPdf() {
    const email = reportEmailDest.trim();
    if (!email) {
      window.alert("Cadastre o e-mail de destino em Configurações.");
      return;
    }
    if (!isPlausibleEmail(email)) {
      window.alert("O e-mail em Configurações não parece válido. Corrija e guarde antes de enviar.");
      return;
    }
    if (!assinaturaConfirmadaNome) {
      window.alert("Confirme a assinatura (escolha o assinante e OK) antes de enviar.");
      return;
    }
    const list = await buildPdfParamsListForDatasAssinadas();
    if (list.length === 0) {
      window.alert("Não há dias assinados. Use Assinar e conclua o fluxo (dia atual ou períodos).");
      return;
    }
    try {
      await openGmailComposeWithDeparturesPdfList(list, email);
    } catch {
      window.alert("Não foi possível preparar o envio. Use Gerar PDF e envie manualmente pelo Gmail.");
    }
  }

  const showPainelEscolherMotorista =
    actionsToolbarOpen && datasAssinatura.length > 0 && !assinaturaConfirmadaNome;

  return (
    <Card className="shadow-[0_22px_56px_-14px_rgba(0,0,0,0.45),0_12px_32px_-10px_rgba(0,0,0,0.3)]">
      <CardHeader
        className={cn(
          "flex flex-col gap-3 space-y-0 border-b border-[hsl(var(--border))] pb-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4",
          actionsToolbarOpen && "pb-4",
        )}
      >
        <CardTitle className="min-w-0 shrink text-[2rem] font-bold leading-tight text-[hsl(var(--primary))] [text-shadow:0_2px_4px_rgba(0,0,0,0.45),0_4px_14px_rgba(0,0,0,0.35)]">
          {title}
        </CardTitle>
        <div className="flex min-w-0 w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:shrink-0">
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                ref={filterDateInputRef}
                id={filterDateId}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="dd/mm/aaaa"
                aria-label="Filtrar por data de saída (dd/mm/aaaa)"
                value={filterDepartureDate}
                onChange={(event) => {
                  const el = event.target;
                  const start = el.selectionStart ?? el.value.length;
                  const { value, caret } = normalizeDatePtBrWithCaret(el.value, start);
                  pendingFilterCaret.current = caret;
                  setFilterDepartureDate(value);
                }}
                className="h-9 w-[min(100%,10.5rem)] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2 text-center font-mono text-sm tabular-nums text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
              />
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  translate="no"
                  className="h-9 w-9 shrink-0 rounded-xl border-[hsl(var(--border))] shadow-sm transition hover:shadow-md"
                  aria-label="Abrir calendário"
                >
                  <CalendarDays className="h-4 w-4 text-[hsl(var(--primary))]" />
                </Button>
              </PopoverTrigger>
            </div>
            <PopoverContent align="end" className="border-0 bg-transparent p-0 shadow-none">
              <Calendar
                mode="single"
                selected={selectedDate}
                defaultMonth={selectedDate ?? new Date()}
                onSelect={(d) => {
                  setFilterDepartureDate(d ? formatDateToPtBr(d) : "");
                  setCalendarOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9 shrink-0 rounded-lg"
            aria-expanded={actionsToolbarOpen}
            aria-label={actionsToolbarOpen ? "Ocultar ações" : "Mostrar ações (Imprimir, PDF, Enviar, Assinar, Serviço)"}
            onClick={() => setActionsToolbarOpen((o) => !o)}
          >
            {actionsToolbarOpen ? (
              <ChevronDown className="h-4 w-4 text-[hsl(var(--foreground))]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[hsl(var(--foreground))]" />
            )}
          </Button>
          <div
            className="flex h-9 min-w-[7.5rem] items-center justify-center gap-1.5 rounded-lg border border-[hsl(var(--primary))] bg-[hsl(var(--primary)/0.1)] px-3 text-sm font-medium shadow-sm"
            role="status"
            aria-live="polite"
            aria-label={
              dayDepartureCount === null
                ? "Informe uma data de saída completa para ver a quantidade no dia"
                : `Saídas cadastradas no dia: ${dayDepartureCount}`
            }
          >
            <span className="whitespace-nowrap text-[hsl(var(--primary))]">Número de Saídas</span>
            <span className="min-w-[1.25rem] text-center font-mono font-semibold tabular-nums text-[hsl(var(--primary))]">
              {dayDepartureCount === null ? "—" : dayDepartureCount}
            </span>
          </div>
          {actionsToolbarOpen ? (
            <>
              <Button
                type="button"
                variant="default"
                size="sm"
                className="shrink-0"
                onClick={() => window.print()}
              >
                Imprimir
              </Button>
              <Button type="button" variant="default" size="sm" className="shrink-0" onClick={handleGerarPdf}>
                Gerar PDF
              </Button>
              <Button type="button" variant="default" size="sm" className="shrink-0" onClick={handleEnviarPdf}>
                Enviar
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                className="shrink-0"
                aria-pressed={assinarOpcoesModalOpen || assinarPeriodosCalendarioOpen}
                onClick={() => setAssinarOpcoesModalOpen(true)}
              >
                Assinar
              </Button>
              {filterTipo === "Administrativa" ? (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="shrink-0"
                  onClick={() => setServicoModalOpen(true)}
                >
                  Serviço
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="pt-4">
        <DepartureDeleteOrCancelModal
          open={deleteModalRecords !== null && deleteModalRecords.length > 0}
          onOpenChange={(o) => {
            if (!o) setDeleteModalRecords(null);
          }}
          records={deleteModalRecords}
          onExcluirDefinitivo={removeDeparture}
          onConfirmarCancelamento={handleConfirmarCancelamentoLista}
        />
        <AssinarOpcoesModal
          open={assinarOpcoesModalOpen}
          onOpenChange={setAssinarOpcoesModalOpen}
          onAssinarDiaAtual={handleAssinarDiaAtualEscolhido}
          onAssinarPeriodosAnteriores={() => setAssinarPeriodosCalendarioOpen(true)}
        />
        <AssinarPeriodosCalendarModal
          open={assinarPeriodosCalendarioOpen}
          onOpenChange={setAssinarPeriodosCalendarioOpen}
          onConfirmar={handleConfirmarPeriodosAssinatura}
        />
        {filterTipo === "Administrativa" ? (
          <DetalheServicoServicoModal
            open={servicoModalOpen}
            onOpenChange={setServicoModalOpen}
            filterDatePtBr={filterDepartureDate}
          />
        ) : null}
        <DeparturesDataTable
          rows={rows}
          listColumnOmOrHospital={filterTipo === "Ambulância" ? "hospital" : "om"}
          bodyFontBold
          emptyLabel={emptyMessage}
          onTrashClick={(group) => setDeleteModalRecords(group)}
          onUpdateKmFields={updateDepartureKmFields}
          onEdit={beginEditDeparture}
          unlinkedOccurrences={entriesForPdf(filterDepartureDate, filterTipo)}
        />
        {showPainelEscolherMotorista ? (
          <div className="mx-auto mt-8 flex w-full max-w-2xl flex-col gap-6">
            <div className="flex w-full flex-col items-center gap-3 text-center">
              <label
                htmlFor={assinaturaSelectId}
                className="text-sm font-medium text-[hsl(var(--foreground))]"
              >
                Assinante
              </label>
              <select
                id={assinaturaSelectId}
                value={selectedMotoristaAssinatura}
                onChange={(e) => setSelectedMotoristaAssinatura(e.target.value)}
                disabled={catalogItems.motoristas.length === 0}
                className={cn(sotFormSelectClass, "max-w-[22rem]")}
              >
                <option value="">Selecione o motorista…</option>
                {catalogItems.motoristas.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {catalogItems.motoristas.length === 0 ? (
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  Nenhum motorista cadastrado. Cadastre em <strong>Frota e Pessoal</strong> →{" "}
                  <strong>Motorista</strong>.
                </p>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="min-w-[5rem]"
                  disabled={!selectedMotoristaAssinatura.trim()}
                  onClick={handleConfirmarAssinatura}
                >
                  OK
                </Button>
              )}
            </div>
          </div>
        ) : null}

        {assinaturaConfirmadaNome && assinaturaConfirmadaDisplay ? (
          <div className="mx-auto mt-8 flex w-full max-w-md flex-col items-center gap-0 text-center print:break-inside-avoid">
            <div className="flex w-full max-w-xs flex-col items-stretch gap-0">
              <div className="relative min-h-[3rem] w-full border-0 border-b-2 border-[hsl(var(--foreground))] bg-transparent">
                {assinaturaConfirmadaDisplay.rubricaThiagoPng ? (
                  <img
                    src={rubricaThiagoPublicUrl()}
                    alt=""
                    className="pointer-events-none absolute bottom-0 left-1/2 max-h-[3.25rem] w-auto max-w-[min(100%,18rem)] -translate-x-1/2 object-contain object-bottom"
                  />
                ) : null}
              </div>
              <span className="sr-only">Área para assinatura manuscrita</span>
            </div>
            <div className="mt-4 flex w-full flex-col items-center gap-1">
              {assinaturaConfirmadaDisplay.lines.map((line) => (
                <p
                  key={line.text}
                  className={cn(
                    line.muted
                      ? "text-sm font-medium text-[hsl(var(--muted-foreground))]"
                      : line.bold
                        ? "text-base font-semibold text-[hsl(var(--foreground))]"
                        : "text-sm text-[hsl(var(--foreground))]",
                  )}
                >
                  {line.text}
                </p>
              ))}
            </div>
            {datasAssinatura.length > 0 ? (
              <p className="mt-3 max-w-md text-center text-xs leading-relaxed text-[hsl(var(--muted-foreground))]">
                Assinatura aplicável aos dias:{" "}
                <span className="font-medium text-[hsl(var(--foreground))]">
                  {sortDatasPtBr(datasAssinatura).join(", ")}
                </span>
              </p>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-3 text-[hsl(var(--muted-foreground))]"
              onClick={() => {
                setAssinaturaConfirmadaNome(null);
                setSelectedMotoristaAssinatura("");
              }}
            >
              Alterar assinante
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
