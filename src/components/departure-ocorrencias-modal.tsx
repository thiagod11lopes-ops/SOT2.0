import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import type { DepartureRecord } from "../types/departure";
import { cn } from "../lib/utils";
import { MOBILE_MODAL_ABOVE_BOTTOM_TABS_OVERLAY_CLASS } from "../saidas-mobile/mobileModalOverlayClass";
import { primaryPlacaFromViaturasField } from "../lib/viaturaPlaca";
import { labelItemVistoria, registrarAlteracaoVistoriaDoMotorista } from "../lib/ocorrenciaVistoria";
import type { ChecklistKey } from "../lib/vistoriaInspectionShared";
import { Button } from "./ui/button";
import { OccurrenceRubricaCapturePanel } from "./occurrence-rubrica-capture-panel";
import { OcorrenciaVistoriaItemSelect } from "./ocorrencia-vistoria-item-select";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: DepartureRecord | null;
  onSave: (id: string, texto: string, rubrica: string) => void;
  /** Mobile: modal no topo da tela, sobre todo o conteúdo. */
  alignTop?: boolean;
  /** Mobile: modal acima da barra Administrativo / Serviço (formulário de saída). */
  alignAboveBottomTabs?: boolean;
  /** Motorista logado (mobile). Sem ele, usa o motorista da própria saída. */
  motoristaLogado?: string | null;
};

function isPlaceholderAsd(value: string): boolean {
  const t = value.trim();
  return t === "" || t.toUpperCase() === "ASD";
}

export function DepartureOcorrenciasModal({
  open,
  onOpenChange,
  record,
  onSave,
  alignTop = false,
  alignAboveBottomTabs = false,
  motoristaLogado = null,
}: Props) {
  const titleId = useId();
  const textId = useId();
  const [draft, setDraft] = useState("");
  const [step, setStep] = useState<"form" | "rubrica">("form");
  const [rubricaPadKey, setRubricaPadKey] = useState(0);
  const [itemKey, setItemKey] = useState<ChecklistKey | "">("");
  const [saving, setSaving] = useState(false);
  /** Só ocorrências novas geram vistoria; editar uma existente não duplica o registro. */
  const [ocorrenciaNova, setOcorrenciaNova] = useState(true);

  useEffect(() => {
    if (open && record) {
      setDraft(record.ocorrencias ?? "");
      setItemKey("");
      setSaving(false);
      setOcorrenciaNova(!(record.ocorrencias ?? "").trim());
      setStep("form");
      setRubricaPadKey((k) => k + 1);
    }
  }, [open, record]);

  if (!open || !record) return null;

  const r = record;
  const placaVistoria = primaryPlacaFromViaturasField(r.viaturas ?? "");
  const motoristaVistoria = (motoristaLogado ?? "").trim() || (r.motoristas ?? "").trim();
  /** Item da vistoria obrigatório quando há viatura e motorista identificados (saída sem «ASD»). */
  const exigeItemVistoria =
    ocorrenciaNova && !isPlaceholderAsd(placaVistoria) && !isPlaceholderAsd(motoristaVistoria);

  function fechar() {
    if (saving) return;
    onOpenChange(false);
  }

  function handleGuardar() {
    if (!draft.trim()) {
      window.alert("Descreva a ocorrência antes de guardar.");
      return;
    }
    if (exigeItemVistoria && !itemKey) {
      window.alert("Escolha o item da vistoria (Lanternagem, Elétrica, etc.).");
      return;
    }
    setRubricaPadKey((k) => k + 1);
    setStep("rubrica");
  }

  async function handleConfirmarRubrica(rubricaDataUrl: string) {
    if (saving) return;
    const textoDigitado = draft.trim();
    if (exigeItemVistoria && itemKey) {
      setSaving(true);
      try {
        await registrarAlteracaoVistoriaDoMotorista({
          motorista: motoristaVistoria,
          viatura: placaVistoria,
          dataPtBr: r.dataSaida,
          checklistKey: itemKey,
          observacao: textoDigitado,
          rubricaDataUrl,
        });
      } catch (e) {
        console.error("[SOT] Gravar alteração na vistoria (ocorrência da saída):", e);
        window.alert(
          e instanceof Error
            ? e.message
            : "Não foi possível gravar a alteração na vistoria. Tente novamente.",
        );
        setSaving(false);
        return;
      }
      setSaving(false);
      onSave(r.id, `[${labelItemVistoria(itemKey)}] ${textoDigitado}`, rubricaDataUrl);
      onOpenChange(false);
      return;
    }
    onSave(r.id, textoDigitado, rubricaDataUrl);
    onOpenChange(false);
  }

  return createPortal(
    <div
      className={cn(
        alignAboveBottomTabs
          ? cn(MOBILE_MODAL_ABOVE_BOTTOM_TABS_OVERLAY_CLASS, "z-[500]")
          : cn(
              "pointer-events-auto fixed left-0 right-0 top-[var(--vv-top,0px)] h-[var(--vv-h,100dvh)] flex justify-center bg-black/55 p-4",
              alignTop
                ? "z-[500] items-start pt-[max(1rem,env(safe-area-inset-top,0px))]"
                : "z-[290] items-end sm:items-center",
            ),
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) fechar();
      }}
    >
      <div
        className={cn(
          "w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 shadow-2xl",
          alignAboveBottomTabs
            ? "max-h-[calc(var(--vv-h,100dvh)-7rem-var(--safe-bottom,0px))]"
            : "max-h-[calc(var(--vv-h,100dvh)-2rem)]",
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="text-lg font-semibold text-[hsl(var(--foreground))]">
          Ocorrências
        </h2>

        {step === "form" ? (
          <>
            <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
              Texto livre associado a esta saída. Aparece abaixo da linha no PDF gerado (Gerar PDF / Enviar), com rubrica
              ao lado.
            </p>
            {exigeItemVistoria ? (
              <div className="mt-4">
                <OcorrenciaVistoriaItemSelect
                  value={itemKey}
                  onChange={setItemKey}
                  label="Item da vistoria (obrigatório)"
                  hint={`Viatura ${placaVistoria}. Vai também para a vistoria em nome de ${motoristaVistoria}, como alteração neste item (não substitui a vistoria completa do dia).`}
                />
              </div>
            ) : null}
            <label htmlFor={textId} className="mt-4 block text-sm font-medium text-[hsl(var(--foreground))]">
              Descrição da ocorrência
            </label>
            <textarea
              id={textId}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={6}
              className="mt-1.5 w-full resize-y rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
              placeholder="Descreva a ocorrência…"
            />
            <div className="sticky bottom-0 z-10 -mx-5 -mb-5 mt-6 flex flex-wrap justify-end gap-2 border-t border-[hsl(var(--border))] bg-[hsl(var(--card))] px-5 py-3">
              <Button type="button" onClick={fechar}>
                Cancelar
              </Button>
              <Button type="button" variant="default" onClick={handleGuardar}>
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
              padKey={`${r.id}-${rubricaPadKey}`}
              initialRubrica={r.ocorrenciasRubrica || null}
              onCancel={() => {
                if (!saving) setStep("form");
              }}
              onConfirm={(url) => {
                void handleConfirmarRubrica(url);
              }}
            />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
