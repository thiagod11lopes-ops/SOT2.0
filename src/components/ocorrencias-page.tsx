import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { useEffect, useState, useMemo } from "react";
import { AlertTriangle, Check, Trash2, X } from "lucide-react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { subscribeDepartures, getDepartureRecord, upsertDepartureRecord } from "../lib/firebase/departuresFirestore";
import type { DepartureRecord } from "../types/departure";
import {
  subscribeSotStateDoc,
  SOT_STATE_DOC,
  readSotStateDocFromServer,
  setSotStateDocWithRetry,
} from "../lib/firebase/sotStateFirestore";
import { cn } from "../lib/utils";
import { normalizeLegacyDateToPtBr } from "../lib/dateFormat";
import { parseHhMm, normalize24hTime } from "../lib/timeInput";
import { useNovaOcorrenciaAvisos } from "../context/nova-ocorrencia-avisos-context";
import { useSotDesktopAccess } from "../context/sot-desktop-access-context";
import { departureEditLoginInitial } from "../lib/departureEditAccess";
import {
  aceitouPorLoginForOccurrence,
  findAvisoForOccurrence,
} from "../lib/novaOcorrenciaAvisos";
import { CHECKLIST_ITEMS, isChecklistKey } from "../lib/vistoriaInspectionShared";

interface Occurrence {
  id: string;
  dataLabel: string;
  horaLabel: string;
  sortKey: number;
  description: string;
  placa?: string;
  motorista: string;
  rubricas?: string[];
  isUnlinked: boolean;
  /** Item do checklist / tipo de sinistro (ocorrência com VTR → vistoria). */
  checklistKey?: string;
  /** Linha só do aviso «Nova ocorrência» (ex.: obs. de recebimento), sem registo de saída. */
  isAvisoPendente?: boolean;
}

interface UnlinkedOccurrencePayload {
  createdAt: number;
  id: string;
  dataSaida: string;
  tipo: string;
  texto: string;
  rubrica?: string;
  motorista?: string;
  placa?: string;
  checklistKey?: string;
}

function isUnlinkedOccurrenceId(id: string): boolean {
  return id.startsWith("uo-");
}

function formatMotoristaLabel(value: string | undefined): string {
  const t = value?.trim();
  return t && t.length > 0 ? t : "—";
}

/** data:image contém vírgula (ex.: data:image/png;base64,...) — não dividir nesse caso. */
function rubricasFromDepartureField(value: string | undefined): string[] | undefined {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("data:image")) return [trimmed];
  const parts = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}

function formatTimeFromEpoch(epoch: number | undefined): string | null {
  if (!epoch || !Number.isFinite(epoch) || epoch <= 0) return null;
  return new Date(epoch).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatLinkedOccurrenceData(record: DepartureRecord): string {
  const normalized = normalizeLegacyDateToPtBr(record.dataSaida ?? "");
  return normalized || "—";
}

function formatLinkedOccurrenceHora(record: DepartureRecord): string {
  const rawHora = (record.horaSaida ?? "").trim();
  if (!rawHora) return "—";
  const parsed = parseHhMm(rawHora);
  if (parsed) {
    return `${String(parsed.h).padStart(2, "0")}:${String(parsed.m).padStart(2, "0")}`;
  }
  const normalized = normalize24hTime(rawHora);
  if (normalized) return normalized;
  return rawHora;
}

function RubricaCell({ rubricas }: { rubricas?: string[] }) {
  if (!rubricas || rubricas.length === 0) {
    return <span className="text-[hsl(var(--muted-foreground))]">—</span>;
  }
  const first = rubricas[0]?.trim();
  if (first && first.startsWith("data:image")) {
    return (
      <div className="inline-flex rounded-lg border border-[hsl(var(--border))] bg-white p-1 shadow-sm">
        <img
          src={first}
          alt="Rubrica"
          className="max-h-12 max-w-[7rem] object-contain"
        />
      </div>
    );
  }
  return <span className="text-sm">{rubricas.join(", ")}</span>;
}

export function OcorrenciasPage() {
  const { doc, dismissBySourceId, pendentes, aceitarOcorrencia } = useNovaOcorrenciaAvisos();
  const { nomeGuerraAtual } = useSotDesktopAccess();
  const [departuresOccurrences, setDeparturesOccurrences] = useState<Occurrence[]>([]);
  const [unlinkedOccurrences, setUnlinkedOccurrences] = useState<Occurrence[]>([]);
  const [showDeleteConfirmationModal, setShowDeleteConfirmationModal] = useState(false);
  const [occurrenceToDeleteId, setOccurrenceToDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  function aceitarOcorrenciaDaLinha(occurrence: Occurrence) {
    const login = nomeGuerraAtual.trim();
    if (!login) {
      window.alert("Inicie sessão com o seu nome de guerra para aceitar a ocorrência.");
      return;
    }
    aceitarOcorrencia({
      avisoId: occurrence.isAvisoPendente ? occurrence.id : undefined,
      sourceId: occurrence.isAvisoPendente ? undefined : occurrence.id,
      description: occurrence.description,
      login,
    });
  }

  useEffect(() => {
    const unsubscribe = subscribeDepartures(
      (departureRecords: DepartureRecord[]) => {
        const extractedOccurrences: Occurrence[] = [];
        departureRecords.forEach((record) => {
          if (record.ocorrencias && record.ocorrencias.trim().length > 0) {
            extractedOccurrences.push({
              id: record.id,
              dataLabel: formatLinkedOccurrenceData(record),
              horaLabel: formatLinkedOccurrenceHora(record),
              sortKey: record.createdAt ?? 0,
              description: record.ocorrencias,
              placa: record.viaturas.trim() || undefined,
              motorista: formatMotoristaLabel(record.motoristas),
              rubricas: rubricasFromDepartureField(record.ocorrenciasRubrica),
              isUnlinked: false,
            });
          }
        });
        setDeparturesOccurrences(extractedOccurrences);
      },
      (error) => {
        console.error("Erro ao buscar ocorrências dos departures:", error);
        setDeparturesOccurrences([]);
      },
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeSotStateDoc(
      SOT_STATE_DOC.ocorrenciasDesvinculadas,
      (payload) => {
        if (
          payload &&
          typeof payload === "object" &&
          "items" in payload &&
          Array.isArray((payload as { items: unknown[] }).items)
        ) {
          const rawItems = (payload as { items: UnlinkedOccurrencePayload[] }).items;
          const extractedUnlinked: Occurrence[] = rawItems.map((item) => {
            const placa = typeof item.placa === "string" ? item.placa.trim() : "";
            const checklistKey =
              typeof item.checklistKey === "string" ? item.checklistKey.trim() : "";
            return {
              id: item.id,
              dataLabel: normalizeLegacyDateToPtBr(item.dataSaida) || "—",
              horaLabel:
                formatTimeFromEpoch(item.createdAt) ?? "—",
              sortKey: item.createdAt,
              description: item.texto,
              placa: placa || undefined,
              motorista: formatMotoristaLabel(item.motorista),
              rubricas: item.rubrica ? [item.rubrica] : undefined,
              isUnlinked: true,
              checklistKey: checklistKey || undefined,
            };
          });
          setUnlinkedOccurrences(extractedUnlinked);
        } else {
          setUnlinkedOccurrences([]);
        }
      },
      (error) => {
        console.error("Erro ao buscar ocorrências desvinculadas do Firestore:", error);
        setUnlinkedOccurrences([]);
      },
    );
    return () => unsubscribe();
  }, []);

  const allOccurrences = useMemo(() => {
    const combined = [...departuresOccurrences, ...unlinkedOccurrences];
    const coveredIds = new Set(combined.map((o) => o.id));
    const coveredDescs = new Set(
      combined.map((o) => o.description.trim().toLowerCase()).filter(Boolean),
    );
    for (const a of pendentes) {
      if (a.sourceId && coveredIds.has(a.sourceId)) continue;
      if (coveredDescs.has(a.description.trim().toLowerCase())) continue;
      coveredDescs.add(a.description.trim().toLowerCase());
      combined.push({
        id: a.id,
        dataLabel: new Date(a.createdAt).toLocaleDateString("pt-BR"),
        horaLabel: formatTimeFromEpoch(a.createdAt) ?? "—",
        sortKey: a.createdAt,
        description: a.description,
        placa: a.placa || undefined,
        motorista: "—",
        isUnlinked: !a.placa,
        isAvisoPendente: true,
      });
    }
    return combined.sort((a, b) => b.sortKey - a.sortKey);
  }, [departuresOccurrences, unlinkedOccurrences, pendentes]);

  function handleDeleteClick(occurrenceId: string) {
    setOccurrenceToDeleteId(occurrenceId);
    setShowDeleteConfirmationModal(true);
  }

  async function confirmDelete() {
    if (!occurrenceToDeleteId || deleting) return;
    setDeleting(true);

    const isUnlinked = isUnlinkedOccurrenceId(occurrenceToDeleteId);

    try {
      dismissBySourceId(occurrenceToDeleteId);
      if (isUnlinked) {
        const docRef = await readSotStateDocFromServer(SOT_STATE_DOC.ocorrenciasDesvinculadas);
        if (
          docRef &&
          typeof docRef === "object" &&
          "items" in docRef &&
          Array.isArray((docRef as { items: unknown[] }).items)
        ) {
          const currentItems = (docRef as { items: UnlinkedOccurrencePayload[] }).items;
          const updatedItems = currentItems.filter((item) => item.id !== occurrenceToDeleteId);
          await setSotStateDocWithRetry(SOT_STATE_DOC.ocorrenciasDesvinculadas, { items: updatedItems });
        }
      } else {
        const departureRecord = await getDepartureRecord(occurrenceToDeleteId);
        if (departureRecord) {
          await upsertDepartureRecord({
            ...departureRecord,
            ocorrencias: "",
            ocorrenciasRubrica: "",
          });
        }
      }
    } catch (error) {
      console.error(`[OcorrenciasPage] Erro ao excluir ocorrência ${occurrenceToDeleteId}:`, error);
      window.alert("Erro ao excluir ocorrência. Tente novamente.");
    } finally {
      setDeleting(false);
      setOccurrenceToDeleteId(null);
      setShowDeleteConfirmationModal(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/25">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[hsl(var(--foreground))]">
              Ocorrências
            </h2>
            <p className="mt-0.5 text-sm text-[hsl(var(--muted-foreground))]">
              Registos de saídas e ocorrências avulsas (sem placa), mais recentes primeiro.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 self-start rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-1.5 text-sm shadow-sm sm:self-auto">
          <span className="font-medium text-[hsl(var(--foreground))]">{allOccurrences.length}</span>
          <span className="text-[hsl(var(--muted-foreground))]">
            {allOccurrences.length === 1 ? "registo" : "registos"}
          </span>
        </div>
      </div>

      {allOccurrences.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[hsl(var(--border))] bg-[hsl(var(--muted))]/25 px-6 py-14 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-[hsl(var(--muted-foreground))]/60" aria-hidden />
          <p className="mt-3 text-sm font-medium text-[hsl(var(--foreground))]">
            Nenhuma ocorrência registrada
          </p>
          <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
            As ocorrências aparecem aqui quando são guardadas numa saída ou sem vincular placa.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-sm">
          <Table
            wrapperClassName="overflow-x-auto"
            className="min-w-[52rem] border-collapse"
          >
            <TableHeader className="sticky top-0 z-10 border-b border-[hsl(var(--border))] bg-[hsl(var(--muted))]/80 backdrop-blur-sm [&_tr]:bg-transparent">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-[6.5rem] whitespace-nowrap">Data</TableHead>
                <TableHead className="w-[5.5rem] whitespace-nowrap">Hora</TableHead>
                <TableHead className="min-w-[12rem]">Descrição</TableHead>
                <TableHead className="w-[6.5rem]">Placa</TableHead>
                <TableHead className="min-w-[8rem]">Motorista</TableHead>
                <TableHead className="w-[8.5rem]">Rubrica</TableHead>
                <TableHead className="w-[7.5rem] text-center">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_tr:nth-child(odd)]:bg-transparent [&_tr:nth-child(even)]:bg-[hsl(var(--muted))]/20">
              {allOccurrences.map((occurrence) => {
                const aviso = findAvisoForOccurrence(doc, occurrence);
                const pendente = Boolean(
                  aviso ? !aviso.dismissed : occurrence.isAvisoPendente,
                );
                const aceiteLogin =
                  aceitouPorLoginForOccurrence(doc, occurrence) ||
                  (aviso?.aceitouPorLogin ?? "").trim();
                const inicial = departureEditLoginInitial(aceiteLogin);
                return (
                  <TableRow
                    key={occurrence.id}
                    className="group border-[hsl(var(--border))]/60 transition-colors hover:bg-[hsl(var(--accent))]/30"
                  >
                    <TableCell className="whitespace-nowrap font-medium tabular-nums text-[hsl(var(--foreground))]">
                      {occurrence.dataLabel}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-[hsl(var(--muted-foreground))]">
                      {occurrence.horaLabel}
                    </TableCell>
                    <TableCell className="max-w-md">
                      <div className="px-1 py-0.5">
                        <p className="line-clamp-3 text-sm leading-snug text-[hsl(var(--foreground))]">
                          {occurrence.description}
                        </p>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {occurrence.checklistKey && isChecklistKey(occurrence.checklistKey) ? (
                            <span className="inline-flex rounded-md bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-800">
                              {CHECKLIST_ITEMS.find((i) => i.key === occurrence.checklistKey)?.label ??
                                occurrence.checklistKey}
                            </span>
                          ) : null}
                          {pendente ? (
                            <span className="inline-flex rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                              Aguardando aceite
                            </span>
                          ) : occurrence.isUnlinked && !occurrence.placa ? (
                            <span className="inline-flex rounded-md bg-slate-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                              Sem saída
                            </span>
                          ) : occurrence.isUnlinked && occurrence.placa ? (
                            <span className="inline-flex rounded-md bg-slate-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                              VTR → vistoria
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {occurrence.placa ? (
                        <span className="inline-flex rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 py-0.5 font-mono text-xs font-semibold tracking-wide">
                          {occurrence.placa}
                        </span>
                      ) : (
                        <span className="text-[hsl(var(--muted-foreground))]">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "text-sm",
                          occurrence.motorista === "—"
                            ? "text-[hsl(var(--muted-foreground))]"
                            : "font-medium text-[hsl(var(--foreground))]",
                        )}
                      >
                        {occurrence.motorista}
                      </span>
                    </TableCell>
                    <TableCell>
                      <RubricaCell rubricas={occurrence.rubricas} />
                    </TableCell>
                    <TableCell className="text-center">
                      <div className="inline-flex items-center justify-center gap-0.5">
                        {pendente ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Aceitar ocorrência (para o alerta na página inicial)"
                            className="h-8 w-8 rounded-lg text-emerald-700 opacity-90 transition-opacity hover:bg-emerald-500/10 hover:text-emerald-800 group-hover:opacity-100"
                            onClick={() => aceitarOcorrenciaDaLinha(occurrence)}
                          >
                            <Check className="h-4 w-4" />
                          </Button>
                        ) : inicial ? (
                          <span
                            className="sot-edit-login-inicial mr-0.5 inline-flex h-8 w-7 items-center justify-center"
                            title={`Aceite por ${aceiteLogin}`}
                            aria-label={`Aceite por ${aceiteLogin}`}
                          >
                            {inicial}
                          </span>
                        ) : null}
                        {occurrence.isAvisoPendente ? null : (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Excluir ocorrência"
                            className="h-8 w-8 rounded-lg opacity-70 transition-opacity group-hover:opacity-100 hover:bg-red-500/10 hover:text-red-600"
                            onClick={() => handleDeleteClick(occurrence.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={showDeleteConfirmationModal} onOpenChange={setShowDeleteConfirmationModal}>
        <DialogContent hideCloseButton className="gap-0 overflow-hidden p-0">
          <div className="relative border-b border-red-200/80 bg-red-50 px-6 py-4 dark:border-red-900/50 dark:bg-red-950/40">
            <DialogHeader className="space-y-2">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-sm">
                  <Trash2 className="h-5 w-5" aria-hidden />
                </div>
                <div className="min-w-0 flex-1 pr-8">
                  <DialogTitle className="text-red-950 dark:text-red-50">
                    Confirmar exclusão
                  </DialogTitle>
                  <DialogDescription className="mt-1.5 text-red-900/80 dark:text-red-100/80">
                    Tem certeza de que deseja excluir esta ocorrência? Esta ação não pode ser desfeita.
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <DialogClose asChild>
              <Button
                variant="ghost"
                className="absolute right-3 top-3 h-8 w-8 p-0 text-red-800 hover:bg-red-100 hover:text-red-950 dark:text-red-200 dark:hover:bg-red-900/40 dark:hover:text-red-50"
                onClick={() => setShowDeleteConfirmationModal(false)}
              >
                <X className="h-4 w-4" />
                <span className="sr-only">Fechar</span>
              </Button>
            </DialogClose>
          </div>
          <DialogFooter className="border-t border-[hsl(var(--border))] bg-[hsl(var(--card))] px-6 py-4">
            <DialogClose asChild>
              <Button
                variant="outline"
                className="border-[hsl(var(--border))] bg-[hsl(var(--background))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"
                onClick={() => setShowDeleteConfirmationModal(false)}
                disabled={deleting}
              >
                Cancelar
              </Button>
            </DialogClose>
            <Button
              variant="default"
              className="bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500/40"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? "Excluindo…" : "Excluir ocorrência"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
