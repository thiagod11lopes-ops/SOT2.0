import { useEffect, useId, useState } from "react";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import {
  addDaysPtBr,
  getCurrentDatePtBr,
  isCompleteDatePtBr,
  normalizeDatePtBrWithCaret,
} from "../lib/dateFormat";
import { loadActiveMobileMotorista } from "../lib/mobileMotoristaCredentials";
import { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO } from "../lib/passagemServico";
import { cn } from "../lib/utils";
import { Button } from "../components/ui/button";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";

export { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO };

type Modo = "sem" | "com";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDatePtBr: string;
  motoristaLogado?: string | null;
};

export function PassagemServicoModal({
  open,
  onOpenChange,
  defaultDatePtBr,
  motoristaLogado = null,
}: Props) {
  const titleId = useId();
  const textId = useId();
  const dataDeId = useId();
  const dataParaId = useId();
  const { addUnlinkedOccurrence } = useUnlinkedOccurrences();
  const [modo, setModo] = useState<Modo>("sem");
  const [texto, setTexto] = useState(PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO);
  const [dataDe, setDataDe] = useState("");
  const [dataPara, setDataPara] = useState("");

  useEffect(() => {
    if (!open) return;
    setModo("sem");
    setTexto(PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO);
    const hoje = getCurrentDatePtBr();
    setDataPara(hoje);
    setDataDe(addDaysPtBr(hoje, -1));
  }, [open]);

  if (!open) return null;

  function escolherModo(next: Modo) {
    setModo(next);
    if (next === "sem") {
      setTexto(PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO);
    } else {
      setTexto("");
    }
  }

  function fechar() {
    onOpenChange(false);
  }

  function confirmar() {
    const textoFinal = texto.trim();
    if (!textoFinal) return;
    if (!isCompleteDatePtBr(dataDe) || !isCompleteDatePtBr(dataPara)) return;
    const motorista =
      (motoristaLogado ?? loadActiveMobileMotorista() ?? "").trim() || undefined;
    const rotulo = modo === "sem" ? "Sem ocorrência" : "Com ocorrência";
    addUnlinkedOccurrence({
      dataSaida: dataPara.trim() || defaultDatePtBr.trim(),
      tipo: "Ambulância",
      texto: `[Passagem de serviço — ${rotulo} — ${dataDe.trim()} → ${dataPara.trim()}]\n${textoFinal}`,
      motorista,
    });
    fechar();
  }

  const datasOk = isCompleteDatePtBr(dataDe) && isCompleteDatePtBr(dataPara);

  return (
    <div
      className={cn(MOBILE_MODAL_OVERLAY_CLASS, "z-[520]")}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) fechar();
      }}
    >
      <div className="flex max-h-[min(88vh,40rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-xl">
        <div className="shrink-0 border-b border-[hsl(var(--border))] px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold text-[hsl(var(--foreground))]">
            Passagem de serviço
          </h2>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            Registo da passagem de serviço do motorista de viatura.
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
          <div className="space-y-2">
            <p className="text-sm font-semibold text-[hsl(var(--foreground))]">Data da passagem</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor={dataDeId} className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  De (dia anterior)
                </label>
                <input
                  id={dataDeId}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="dd/mm/aaaa"
                  value={dataDe}
                  onChange={(e) => {
                    const el = e.target;
                    const start = el.selectionStart ?? el.value.length;
                    const { value, caret } = normalizeDatePtBrWithCaret(el.value, start);
                    setDataDe(value);
                    requestAnimationFrame(() => {
                      try {
                        el.setSelectionRange(caret, caret);
                      } catch {
                        /* ignore */
                      }
                    });
                  }}
                  className="h-10 w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 text-center font-mono text-sm tabular-nums text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={dataParaId} className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                  Para (dia atual)
                </label>
                <input
                  id={dataParaId}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="dd/mm/aaaa"
                  value={dataPara}
                  onChange={(e) => {
                    const el = e.target;
                    const start = el.selectionStart ?? el.value.length;
                    const { value, caret } = normalizeDatePtBrWithCaret(el.value, start);
                    setDataPara(value);
                    requestAnimationFrame(() => {
                      try {
                        el.setSelectionRange(caret, caret);
                      } catch {
                        /* ignore */
                      }
                    });
                  }}
                  className="h-10 w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 text-center font-mono text-sm tabular-nums text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
                />
              </div>
            </div>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Padrão: ontem → hoje. Pode alterar as duas datas.
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-[hsl(var(--foreground))]">Situação</legend>
            <label
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
                modo === "sem"
                  ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))]/10"
                  : "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/30",
              )}
            >
              <input
                type="radio"
                name="passagem-modo"
                className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
                checked={modo === "sem"}
                onChange={() => escolherModo("sem")}
              />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-[hsl(var(--foreground))]">
                  Sem ocorrência
                </span>
                <span className="mt-0.5 block text-xs text-[hsl(var(--muted-foreground))]">
                  Texto padrão de passagem sem anormalidades (editável).
                </span>
              </span>
            </label>
            <label
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
                modo === "com"
                  ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))]/10"
                  : "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/30",
              )}
            >
              <input
                type="radio"
                name="passagem-modo"
                className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
                checked={modo === "com"}
                onChange={() => escolherModo("com")}
              />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-[hsl(var(--foreground))]">
                  Com ocorrência
                </span>
                <span className="mt-0.5 block text-xs text-[hsl(var(--muted-foreground))]">
                  Campo livre para descrever a ocorrência.
                </span>
              </span>
            </label>
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor={textId} className="text-sm font-semibold text-[hsl(var(--foreground))]">
              Texto da passagem
            </label>
            <textarea
              id={textId}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={modo === "sem" ? 7 : 6}
              placeholder={
                modo === "com"
                  ? "Descreva a ocorrência e as condições da passagem de serviço…"
                  : undefined
              }
              className="w-full resize-y rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm leading-relaxed text-[hsl(var(--foreground))] shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
            />
          </div>
        </div>

        <div className="flex shrink-0 gap-2 border-t border-[hsl(var(--border))] px-4 py-3">
          <Button type="button" variant="outline" className="flex-1" onClick={fechar}>
            Cancelar
          </Button>
          <Button
            type="button"
            className="flex-1"
            disabled={texto.trim().length === 0 || !datasOk}
            onClick={confirmar}
          >
            Confirmar
          </Button>
        </div>
      </div>
    </div>
  );
}
