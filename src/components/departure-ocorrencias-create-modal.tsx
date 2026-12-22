import { useEffect, useId, useMemo, useState } from "react";
import { Ambulance, Building2 } from "lucide-react";
import { useNovaOcorrenciaAvisos } from "../context/nova-ocorrencia-avisos-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import { normalizeLegacyDateToPtBr, ptBrToIsoDate } from "../lib/dateFormat";
import {
  buildDemoOcorrenciaTexto,
  DEMO_FINISH_ALERT,
} from "../lib/mobileDemoExamples";
import { loadActiveMobileMotorista } from "../lib/mobileMotoristaCredentials";
import { cn } from "../lib/utils";
import {
  ensureVistoriaCloudStateSyncStarted,
  isVistoriaCloudStateHydrated,
} from "../lib/vistoriaCloudState";
import {
  appendVistoriaInspectionFromOcorrenciaVtr,
  CHECKLIST_ITEMS,
  isChecklistKey,
  type ChecklistKey,
} from "../lib/vistoriaInspectionShared";
import type { DepartureType } from "../types/departure";
import { NAO_VINCULAR_PLACA_VALUE } from "../types/unlinkedOccurrence";
import { OccurrenceRubricaCapturePanel } from "./occurrence-rubrica-capture-panel";
import { Button } from "./ui/button";

type Step = "tipo" | "form" | "rubrica";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDatePtBr: string;
  viaturasAdministrativas: string[];
  ambulancias: string[];
  /** Mobile: modal no topo. */
  alignTop?: boolean;
  /** Nome do motorista logado (mobile); usado em ocorrências sem placa. */
  motoristaLogado?: string | null;
  /** Modo exemplo: escolhe tipo, pré-preenche o formulário e não grava ao confirmar. */
  demoMode?: boolean;
};

export function DepartureOcorrenciasCreateModal({
  open,
  onOpenChange,
  defaultDatePtBr,
  viaturasAdministrativas,
  ambulancias,
  alignTop = false,
  motoristaLogado = null,
  demoMode = false,
}: Props) {
  const titleId = useId();
  const textId = useId();
  const placaId = useId();
  const sinistroId = useId();
  const { pushAviso } = useNovaOcorrenciaAvisos();
  const { addUnlinkedOccurrence } = useUnlinkedOccurrences();

  const [step, setStep] = useState<Step>("tipo");
  const [tipo, setTipo] = useState<DepartureType | null>(null);
  const [dataSaida, setDataSaida] = useState(defaultDatePtBr);
  const [placa, setPlaca] = useState(NAO_VINCULAR_PLACA_VALUE);
  const [sinistroKey, setSinistroKey] = useState<ChecklistKey | "">("");
  const [texto, setTexto] = useState("");
  const [rubricaPadKey, setRubricaPadKey] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDataSaida(defaultDatePtBr);
    setRubricaPadKey((k) => k + 1);
    setSaving(false);
    ensureVistoriaCloudStateSyncStarted();
    setStep("tipo");
    setTipo(null);
    setPlaca(NAO_VINCULAR_PLACA_VALUE);
    setSinistroKey("");
    setTexto("");
  }, [open, defaultDatePtBr]);

  const placaOptions = useMemo(() => {
    const base = tipo === "Ambulância" ? ambulancias : viaturasAdministrativas;
    return [...base].filter((v) => v.trim().length > 0);
  }, [tipo, ambulancias, viaturasAdministrativas]);

  const comViatura = placa !== NAO_VINCULAR_PLACA_VALUE && placa.trim().length > 0;

  if (!open) return null;

  function fechar() {
    onOpenChange(false);
  }

  function escolherTipo(next: DepartureType) {
    setTipo(next);
    if (demoMode) {
      const motoristaNome = (motoristaLogado ?? loadActiveMobileMotorista() ?? "").trim();
      const placas =
        next === "Ambulância" ? ambulancias : viaturasAdministrativas;
      const placaDemo = placas.map((p) => p.trim()).find(Boolean) || "";
      setPlaca(placaDemo || NAO_VINCULAR_PLACA_VALUE);
      setSinistroKey(placaDemo ? "lanternagemGeral" : "");
      setTexto(buildDemoOcorrenciaTexto(motoristaNome));
      setStep("form");
      return;
    }
    setPlaca(NAO_VINCULAR_PLACA_VALUE);
    setSinistroKey("");
    setTexto("");
    setStep("form");
  }

  async function salvarComRubrica(rubricaDataUrl: string) {
    const textoFinal = texto.trim();
    const data = dataSaida.trim();
    if (!tipo || !textoFinal || saving) return;

    if (demoMode) {
      window.alert(DEMO_FINISH_ALERT);
      fechar();
      return;
    }

    const motoristaNome = (motoristaLogado ?? loadActiveMobileMotorista() ?? "").trim();
    const placaFinal = placa === NAO_VINCULAR_PLACA_VALUE ? "" : placa.trim();

    if (placaFinal && !sinistroKey) {
      window.alert("Escolha o tipo de sinistro (igual ao checklist da vistoria).");
      setStep("form");
      return;
    }
    if (placaFinal && !motoristaNome) {
      window.alert("É necessário estar identificado (motorista) para vincular a ocorrência à vistoria.");
      setStep("form");
      return;
    }

    setSaving(true);
    try {
      let vistoriaInspectionId: string | undefined;
      let textoOcorrencia = textoFinal;

      if (placaFinal && isChecklistKey(sinistroKey)) {
        ensureVistoriaCloudStateSyncStarted();
        if (!isVistoriaCloudStateHydrated()) {
          window.alert("A sincronização de vistoria ainda está a carregar. Aguarde alguns segundos e tente novamente.");
          return;
        }
        const iso = ptBrToIsoDate(normalizeLegacyDateToPtBr(data));
        if (!iso) {
          window.alert("Data inválida para gravar na vistoria.");
          return;
        }
        const sinistroLabel =
          CHECKLIST_ITEMS.find((i) => i.key === sinistroKey)?.label ?? sinistroKey;
        textoOcorrencia = `[${sinistroLabel}] ${textoFinal}`;
        vistoriaInspectionId = await appendVistoriaInspectionFromOcorrenciaVtr({
          motorista: motoristaNome,
          viatura: placaFinal,
          inspectionDateIso: iso,
          checklistKey: sinistroKey,
          observacao: textoFinal,
          rubricaDataUrl,
        });
      }

      const sourceId = await addUnlinkedOccurrence({
        dataSaida: data,
        tipo,
        texto: textoOcorrencia,
        rubrica: rubricaDataUrl,
        motorista: motoristaNome || undefined,
        placa: placaFinal || undefined,
        checklistKey: placaFinal && sinistroKey ? sinistroKey : undefined,
        vistoriaInspectionId,
      });

      pushAviso({
        description: textoOcorrencia,
        placa: placaFinal || undefined,
        source: placaFinal ? "ocorrencia_vtr" : "ocorrencia_desvinculada",
        sourceId,
      });
      fechar();
    } catch (e) {
      console.error("[SOT] Guardar ocorrência com VTR/vistoria:", e);
      window.alert(
        e instanceof Error
          ? e.message
          : "Não foi possível gravar a ocorrência na vistoria. Tente novamente.",
      );
    } finally {
      setSaving(false);
    }
  }

  function concluirGuardar() {
    const textoFinal = texto.trim();
    const data = dataSaida.trim();
    if (!tipo) return;
    if (!textoFinal) {
      window.alert("Descreva a ocorrência antes de guardar.");
      return;
    }
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(data)) {
      window.alert("Indique a data no formato dd/mm/aaaa.");
      return;
    }
    if (comViatura && !sinistroKey) {
      window.alert("Escolha o tipo de sinistro da viatura (Lanternagem, Elétrica, etc.).");
      return;
    }
    if (comViatura) {
      const motoristaNome = (motoristaLogado ?? loadActiveMobileMotorista() ?? "").trim();
      if (!motoristaNome) {
        window.alert("Faça login como motorista antes de registar ocorrência com viatura.");
        return;
      }
    }

    setRubricaPadKey((k) => k + 1);
    setStep("rubrica");
  }

  return (
    <div
      className={cn(
        "pointer-events-auto fixed left-0 right-0 top-[var(--vv-top,0px)] h-[var(--vv-h,100dvh)] flex justify-center bg-black/55 p-4",
        alignTop
          ? "z-[500] items-start pt-[max(1rem,env(safe-area-inset-top,0px))]"
          : "z-[320] items-end sm:items-center",
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) fechar();
      }}
    >
      <div
        className="max-h-[calc(var(--vv-h,100dvh)-2rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="text-lg font-semibold text-[hsl(var(--foreground))]">
          Ocorrências
        </h2>

        {step === "tipo" ? (
          <>
            <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
              A ocorrência é para serviço de ambulância ou administrativo?
            </p>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-14 flex-col gap-1 border-sky-400/55 bg-white py-3 font-extrabold text-sky-500 hover:bg-sky-500/10 hover:text-sky-400"
                onClick={() => escolherTipo("Ambulância")}
              >
                <Ambulance className="h-5 w-5 text-sky-500" aria-hidden />
                <span>Serviço</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-14 flex-col gap-1 border-amber-400/55 bg-white py-3 font-extrabold text-amber-600 hover:bg-amber-500/10 hover:text-amber-500"
                onClick={() => escolherTipo("Administrativa")}
              >
                <Building2 className="h-5 w-5 text-amber-600" aria-hidden />
                <span>Administrativo</span>
              </Button>
            </div>
            <div className="mt-6 flex justify-end">
              <Button type="button" onClick={fechar}>
                Cancelar
              </Button>
            </div>
          </>
        ) : step === "form" ? (
          <>
            <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
              {tipo === "Ambulância" ? "Serviço" : "Administrativo"} — pode não vincular viatura, ou
              vincular e escolher o tipo de sinistro (vai também para a vistoria).
            </p>

            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="ocorrencia-data-saida">
                  Data
                </label>
                <input
                  id="ocorrencia-data-saida"
                  value={dataSaida}
                  onChange={(e) => setDataSaida(e.target.value)}
                  placeholder="dd/mm/aaaa"
                  className="h-10 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor={placaId}>
                  Viatura
                </label>
                <select
                  id={placaId}
                  value={placa}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPlaca(next);
                    if (next === NAO_VINCULAR_PLACA_VALUE) setSinistroKey("");
                  }}
                  className="h-10 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm"
                >
                  <option value={NAO_VINCULAR_PLACA_VALUE}>Não vincular viatura</option>
                  {placaOptions.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              {comViatura ? (
                <div className="space-y-1.5">
                  <label className="text-sm font-medium" htmlFor={sinistroId}>
                    Tipo de sinistro
                  </label>
                  <select
                    id={sinistroId}
                    value={sinistroKey}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSinistroKey(isChecklistKey(v) ? v : "");
                    }}
                    className="h-10 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm"
                  >
                    <option value="">— Selecionar —</option>
                    {CHECKLIST_ITEMS.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    Mesmos itens do checklist da vistoria. Só este item fica em «Alterações», com a
                    descrição, rubrica e o seu nome.
                  </p>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor={textId}>
                  Descrição da ocorrência
                </label>
                <textarea
                  id={textId}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  rows={5}
                  className="w-full resize-y rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm"
                  placeholder="Descreva a ocorrência…"
                />
              </div>
            </div>

            <div className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-6 flex flex-wrap justify-end gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--card))] px-5 py-3">
              <Button type="button" onClick={() => setStep("tipo")}>
                Voltar
              </Button>
              <Button type="button" onClick={fechar}>
                Cancelar
              </Button>
              <Button type="button" variant="default" onClick={concluirGuardar}>
                Guardar
              </Button>
            </div>
          </>
        ) : (
          <div className="mt-3">
            {saving ? (
              <p className="mb-2 text-sm text-[hsl(var(--muted-foreground))]">A gravar…</p>
            ) : null}
            <OccurrenceRubricaCapturePanel
              padKey={rubricaPadKey}
              motoristaLabel={motoristaLogado ?? loadActiveMobileMotorista()}
              onCancel={() => {
                if (!saving) setStep("form");
              }}
              onConfirm={(url) => {
                void salvarComRubrica(url);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
