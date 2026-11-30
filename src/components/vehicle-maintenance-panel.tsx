import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { useVehicleMaintenance } from "../context/vehicle-maintenance-context";
import { isoDateToPtBr } from "../lib/dateFormat";
import { downloadVehicleMaintenancePdf } from "../lib/generateVehicleMaintenancePdf";
import {
  getRegistroTrocaOleo,
  maiorKmChegadaPorViatura,
  statusTrocaOleo,
  type StatusTrocaOleo,
} from "../lib/oilMaintenance";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./ui/table";

/** Ordem: ambos excedidos → só KM → só tempo → em dia / sem registro. */
function sortRankManutencao(st: StatusTrocaOleo): number {
  if (st.temRegistro && st.porKm && st.porPrazo) return 0;
  if (st.temRegistro && st.porKm) return 1;
  if (st.temRegistro && st.porPrazo) return 2;
  return 3;
}

function StatusChecklistMark({
  marked,
  accent,
  label,
}: {
  marked: boolean;
  accent: "km" | "tempo";
  label: string;
}) {
  return (
    <span
      className="inline-flex items-center justify-center"
      title={marked ? label : `${label}: não`}
      aria-label={marked ? label : `${label}: não`}
    >
      <span
        className={cn(
          "flex h-7 w-7 items-center justify-center rounded-md border-2 shadow-sm transition-colors",
          marked
            ? accent === "km"
              ? "border-red-600 bg-red-500 text-white"
              : "border-orange-600 bg-orange-500 text-white"
            : "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 text-transparent",
        )}
      >
        {marked ? <Check className="h-4 w-4 stroke-[2.5]" aria-hidden /> : null}
      </span>
    </span>
  );
}

export function VehicleMaintenancePanel() {
  const {
    mapa,
    departures,
    placas,
    setTrocaOleoPlaca,
    preencherTrocasComKmAtual,
  } = useVehicleMaintenance();
  const [pdfBusy, setPdfBusy] = useState(false);

  const placasOrdenadas = useMemo(() => {
    return [...placas]
      .map((placa) => {
        const kmAtual = maiorKmChegadaPorViatura(departures, placa);
        const reg = getRegistroTrocaOleo(mapa, placa);
        const st = statusTrocaOleo(kmAtual, reg);
        return { placa, kmAtual, reg, st };
      })
      .sort((a, b) => {
        const ra = sortRankManutencao(a.st);
        const rb = sortRankManutencao(b.st);
        if (ra !== rb) return ra - rb;
        return a.placa.localeCompare(b.placa, "pt-BR");
      });
  }, [placas, departures, mapa]);

  if (placas.length === 0) {
    return (
      <p className="text-sm text-[hsl(var(--muted-foreground))]">
        Cadastre viaturas na aba <strong>Cadastrar Viatura</strong> para acompanhar a troca de óleo.
      </p>
    );
  }

  const semRegistro = placas.filter((p) => !getRegistroTrocaOleo(mapa, p)).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          O KM atual é o maior valor de <strong>KM chegada</strong> registrado nas abas Saídas Administrativas e
          Saídas de Ambulância. A troca de óleo é considerada devida a cada{" "}
          <strong>10.000 km</strong> ou a cada <strong>6 meses</strong>, o que ocorrer primeiro após a última
          troca registrada. Use <strong>Troca de Óleo</strong> (e salve) ou{" "}
          <strong>Preencher pelo KM atual</strong> para popular as colunas Última / Próxima / Troca por tempo.
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {semRegistro > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const n = preencherTrocasComKmAtual();
                if (n === 0) {
                  window.alert(
                    "Nenhuma viatura pôde ser preenchida. É preciso ter KM atual (chegada nas saídas).",
                  );
                  return;
                }
                window.alert(
                  `${n} viatura(s) preenchida(s) na tabela com o mesmo cálculo do modal Troca de Óleo (KM atual + 10.000 km / +6 meses). Ajuste placa a placa se a data da última troca for outra.`,
                );
              }}
            >
              Preencher pelo KM atual
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={pdfBusy}
            onClick={() => {
              if (pdfBusy) return;
              setPdfBusy(true);
              void downloadVehicleMaintenancePdf({
                placas: placasOrdenadas.map((r) => r.placa),
                departures,
                mapaTrocaOleo: mapa,
              })
                .catch(() => {
                  window.alert("Não foi possível gerar o PDF. Tente novamente.");
                })
                .finally(() => setPdfBusy(false));
            }}
          >
            {pdfBusy ? "Gerando…" : "Gerar PDF"}
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-[hsl(var(--border))]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Viatura</TableHead>
              <TableHead className="whitespace-nowrap">KM atual</TableHead>
              <TableHead>Última troca</TableHead>
              <TableHead className="whitespace-nowrap">PRÓXIMA TROCA</TableHead>
              <TableHead className="whitespace-nowrap">TROCA POR TEMPO</TableHead>
              <TableHead className="whitespace-nowrap text-center">KM Excedido</TableHead>
              <TableHead className="whitespace-nowrap text-center">Tempo Excedido</TableHead>
              <TableHead className="min-w-[12rem] text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {placasOrdenadas.map(({ placa, kmAtual, reg, st }) => {
              const limiteKm =
                st.kmLimite !== null ? `${st.kmLimite.toLocaleString("pt-BR")} km` : "—";
              const limiteData =
                (st.dataLimiteOleoIso !== null ? isoDateToPtBr(st.dataLimiteOleoIso) : "") || "—";

              const ultimaKm =
                reg && st.temRegistro ? `${reg.ultimaTrocaKm.toLocaleString("pt-BR")} km` : "—";
              const ultimaData =
                reg && st.temRegistro ? isoDateToPtBr(reg.ultimaTrocaData) || "—" : "—";

              return (
                <TableRow key={placa}>
                  <TableCell className="font-medium">{placa}</TableCell>
                  <TableCell className="tabular-nums">
                    {kmAtual !== null ? `${kmAtual.toLocaleString("pt-BR")} km` : "—"}
                  </TableCell>
                  <TableCell className="text-sm">
                    {st.temRegistro ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium tabular-nums text-[hsl(var(--foreground))]">{ultimaKm}</span>
                        <span className="whitespace-nowrap text-[hsl(var(--muted-foreground))]">{ultimaData}</span>
                      </div>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-sm font-medium tabular-nums">{limiteKm}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap font-medium">{limiteData}</TableCell>
                  <TableCell className="text-center">
                    <StatusChecklistMark
                      marked={Boolean(st.temRegistro && st.porKm)}
                      accent="km"
                      label="KM excedido"
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <StatusChecklistMark
                      marked={Boolean(st.temRegistro && st.porPrazo)}
                      accent="tempo"
                      label="Tempo excedido"
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setTrocaOleoPlaca(placa)}>
                        Troca de Óleo
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
