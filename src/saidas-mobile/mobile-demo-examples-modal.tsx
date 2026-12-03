import { useState } from "react";
import { Button } from "../components/ui/button";
import {
  activateMobileDemoMode,
  MOBILE_DEMO_EXAMPLE_OPTIONS,
  type MobileDemoExampleKind,
} from "../lib/mobileDemoExamples";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Após activar o modo, destaca o botão a clicar (não abre o fluxo). */
  onLaunch: (kind: MobileDemoExampleKind) => void;
};

/** Modal (superutilizador): escolhe o tipo de demonstração (sem gravar dados). */
export function MobileDemoExamplesModal({ open, onOpenChange, onLaunch }: Props) {
  const [kind, setKind] = useState<MobileDemoExampleKind>("passagem");

  if (!open) return null;

  function handleIniciar() {
    activateMobileDemoMode(kind);
    onOpenChange(false);
    onLaunch(kind);
  }

  return (
    <div
      className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[460]`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-examples-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2
          id="demo-examples-modal-title"
          className="text-lg font-semibold text-[hsl(var(--foreground))]"
        >
          Modo exemplo
        </h2>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          O botão correspondente fica a piscar a laranja — toque nele para iniciar. Ao finalizar, nada
          é gravado.
        </p>
        <label className="mt-4 flex flex-col gap-1.5 text-left">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
            Tipo
          </span>
          <select
            className="min-h-11 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
            value={kind}
            onChange={(e) => setKind(e.target.value as MobileDemoExampleKind)}
            aria-label="Tipo de demonstração"
          >
            {MOBILE_DEMO_EXAMPLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-4 flex flex-col gap-2">
          <Button
            type="button"
            className="min-h-11 w-full rounded-xl font-semibold"
            onClick={handleIniciar}
          >
            Iniciar demonstração
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full rounded-xl font-semibold"
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
        </div>
      </div>
    </div>
  );
}
