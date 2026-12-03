import { useMemo, useState } from "react";
import { Button } from "../components/ui/button";
import { useCatalogItems } from "../context/catalog-items-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import { getCurrentDatePtBr } from "../lib/dateFormat";
import {
  MOBILE_DEMO_EXAMPLE_OPTIONS,
  runMobileDemoExample,
  type MobileDemoExampleKind,
} from "../lib/mobileDemoExamples";
import { listPassagensServicoDoDia } from "../lib/passagemServico";
import { loadActiveMobileMotorista } from "../lib/mobileMotoristaCredentials";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  motoristaLogado?: string | null;
  /** Dia de referência (dd/mm/aaaa), normalmente o filtro mobile. */
  dataParaPtBr?: string;
  /** Chamado após carregar com sucesso (modo exemplo activo). */
  onActivated?: () => void;
};

/** Modal (superutilizador): carrega dados de exemplo para demonstração. */
export function MobileDemoExamplesModal({
  open,
  onOpenChange,
  motoristaLogado = null,
  dataParaPtBr,
  onActivated,
}: Props) {
  const { items: catalog } = useCatalogItems();
  const {
    items,
    addUnlinkedOccurrence,
    addRecebimentoRubricaAPassagem,
    removeUnlinkedOccurrencesByIds,
    removeRecebimentoRubricaDaPassagem,
  } = useUnlinkedOccurrences();
  const [kind, setKind] = useState<MobileDemoExampleKind>("passagem");
  const [busy, setBusy] = useState(false);

  const placas = useMemo(() => {
    const amb = catalog.ambulancias ?? [];
    const adm = catalog.viaturasAdministrativas ?? [];
    return [...amb, ...adm];
  }, [catalog.ambulancias, catalog.viaturasAdministrativas]);

  const motorista =
    (motoristaLogado ?? "").trim() || loadActiveMobileMotorista()?.trim() || "2°SG Thiago Lopes";
  const dataPara = (dataParaPtBr ?? "").trim() || getCurrentDatePtBr();

  if (!open) return null;

  async function handleCarregar() {
    setBusy(true);
    try {
      const msg = await runMobileDemoExample(kind, {
        motorista,
        placas,
        dataParaPtBr: dataPara,
        addUnlinkedOccurrence,
        addRecebimentoRubricaAPassagem,
        findPassagensDoDia: (dataDePtBr) => listPassagensServicoDoDia(items, dataDePtBr),
        removeUnlinkedOccurrencesByIds,
        removeRecebimentoRubricaDaPassagem,
      });
      onActivated?.();
      window.alert(msg);
      onOpenChange(false);
    } catch (e) {
      console.error("[SOT] Exemplo demo:", e);
      window.alert(e instanceof Error ? e.message : "Não foi possível carregar o exemplo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[460]`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-examples-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onOpenChange(false);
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
          Dados de exemplo
        </h2>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Escolha o tipo de demonstração a carregar neste aparelho.
        </p>
        <label className="mt-4 flex flex-col gap-1.5 text-left">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
            Tipo
          </span>
          <select
            className="min-h-11 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
            value={kind}
            disabled={busy}
            onChange={(e) => setKind(e.target.value as MobileDemoExampleKind)}
            aria-label="Tipo de dados de exemplo"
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
            disabled={busy}
            onClick={() => void handleCarregar()}
          >
            {busy ? "A carregar…" : "Carregar exemplo"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full rounded-xl font-semibold"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
        </div>
      </div>
    </div>
  );
}
