import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { Button } from "../components/ui/button";
import { isoDateToPtBr } from "../lib/dateFormat";
import type { MarcarEstadoViaturaItem } from "../lib/novaOcorrenciaAvisos";
import type { NovaOcorrenciaAviso } from "../lib/novaOcorrenciaAvisos";
import { cn } from "../lib/utils";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";

type Props = {
  placa: string;
  marcarItems: MarcarEstadoViaturaItem[];
  ocorrencias: NovaOcorrenciaAviso[];
  onContinuar: () => void;
  onCancel: () => void;
};

/** Avisos da VTR ao iniciar saída: MARCAR (Estado das Viaturas) + ocorrências ainda não canceladas. */
export function IniciarSaidaAvisosModal({
  placa,
  marcarItems,
  ocorrencias,
  onContinuar,
  onCancel,
}: Props) {
  return createPortal(
    <div
      className={cn(MOBILE_MODAL_OVERLAY_CLASS, "z-[555] items-center justify-center pt-8")}
      role="dialog"
      aria-modal="true"
      aria-labelledby="iniciar-saida-avisos-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="flex max-h-[min(calc(var(--vv-h,100dvh)-3rem),36rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-[hsl(var(--card))] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-[hsl(var(--border))] px-4 py-3">
          <h2
            id="iniciar-saida-avisos-title"
            className="flex items-center gap-2 text-base font-semibold text-[hsl(var(--foreground))]"
          >
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden />
            Avisos da viatura {placa}
          </h2>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            Itens com MARCAR em Estado das Viaturas
            {ocorrencias.length > 0 ? " e ocorrências ainda não canceladas nesta VTR" : ""}.
          </p>
        </div>
        <div className="sot-modal-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          {marcarItems.length > 0 ? (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-[hsl(var(--foreground))]">Estado das Viaturas (MARCAR)</p>
              <ul className="space-y-2">
                {marcarItems.map((item) => (
                  <li
                    key={`${item.inspectionId}-${item.itemKey}`}
                    className="rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-2"
                  >
                    <p className="text-sm font-semibold text-orange-700">{item.itemLabel}</p>
                    <p className="text-xs text-[hsl(var(--muted-foreground))]">
                      Data: {isoDateToPtBr(item.inspectionDate) || item.inspectionDate}
                    </p>
                    <p className="mt-1 text-sm text-[hsl(var(--foreground))]">{item.observacao}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {ocorrencias.length > 0 ? (
            <section className="space-y-2">
              <p className="text-sm font-semibold text-[hsl(var(--foreground))]">Ocorrências desta VTR</p>
              <ul className="space-y-2">
                {ocorrencias.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2"
                  >
                    <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Nova ocorrência</p>
                    <p className="mt-1 text-sm whitespace-pre-wrap text-[hsl(var(--foreground))]">
                      {a.description}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <div className="sot-modal-footer flex shrink-0 gap-2 bg-[hsl(var(--card))] border-t border-[hsl(var(--border))] px-4 py-3">
          <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
            Voltar
          </Button>
          <Button type="button" className="flex-1" onClick={onContinuar}>
            Continuar
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
