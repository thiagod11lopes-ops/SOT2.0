import { useEffect, useMemo, useState } from "react";
import { useDepartures } from "../context/departures-context";
import {
  PASSAGEM_TEXTO_PADRAO_DEFAULT,
  usePassagemTextoPadrao,
} from "../context/passagem-texto-padrao-context";
import { useDetalheServico } from "../context/detalhe-servico-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import { downloadRelatorioServicoPdf } from "../lib/generateRelatorioServicoPdf";
import {
  buildRelatorioServico,
  isoRangeForMonth,
  RELATORIO_SERVICO_MAX_DIAS,
  type RelatorioServicoDados,
} from "../lib/relatorioServico";
import { sotFormInputClass } from "../lib/sotFormFieldClasses";
import {
  ensureVistoriaCloudStateSyncStarted,
  getVistoriaCloudState,
  subscribeVistoriaCloudStateChange,
} from "../lib/vistoriaCloudState";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

type Modo = "periodo" | "mensal";

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function currentMonth(): string {
  return todayIso().slice(0, 7);
}

function SummaryCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/25 px-3 py-2">
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className="text-xl font-semibold tabular-nums text-[hsl(var(--foreground))]">{value}</p>
    </div>
  );
}

const TH = "px-2 py-1.5 text-left text-xs font-semibold text-[hsl(var(--foreground))]";
const TD = "px-2 py-1.5 align-top text-xs text-[hsl(var(--foreground))]";

function Tabela({ head, rows, empty }: { head: string[]; rows: string[][]; empty: string }) {
  if (rows.length === 0) {
    return <p className="text-sm italic text-[hsl(var(--muted-foreground))]">{empty}</p>;
  }
  return (
    <div className="max-h-[22rem] overflow-auto rounded-lg border border-[hsl(var(--border))]">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-[hsl(var(--muted))]">
          <tr>
            {head.map((h) => (
              <th key={h} className={TH}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-[hsl(var(--border))]">
              {row.map((cell, j) => (
                <td key={j} className={cn(TD, "whitespace-pre-wrap")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SettingsRelatorioServico() {
  const { bundle } = useDetalheServico();
  const { items: unlinkedItems } = useUnlinkedOccurrences();
  const { departures } = useDepartures();
  const { textoPadrao: passagemTextoPadrao } = usePassagemTextoPadrao();
  const [vistoriaTick, setVistoriaTick] = useState(0);
  const [modo, setModo] = useState<Modo>("periodo");
  const [inicioIso, setInicioIso] = useState(() => `${currentMonth()}-01`);
  const [fimIso, setFimIso] = useState(() => todayIso());
  const [mes, setMes] = useState(() => currentMonth());
  const [dados, setDados] = useState<RelatorioServicoDados | null>(null);

  useEffect(() => {
    ensureVistoriaCloudStateSyncStarted();
    return subscribeVistoriaCloudStateChange(() => setVistoriaTick((t) => t + 1));
  }, []);

  const vistoriaSnapshot = useMemo(() => {
    void vistoriaTick;
    return getVistoriaCloudState();
  }, [vistoriaTick]);

  function gerar() {
    let ini = inicioIso;
    let fim = fimIso;
    if (modo === "mensal") {
      const r = isoRangeForMonth(mes);
      if (!r) {
        window.alert("Selecione o mês do relatório.");
        return;
      }
      ini = r.inicio;
      fim = r.fim;
    }
    if (!ini || !fim) {
      window.alert("Informe a data de início e a data de fim.");
      return;
    }
    if (ini > fim) {
      window.alert("A data de início não pode ser posterior à data de fim.");
      return;
    }
    const resultado = buildRelatorioServico({
      inicioIso: ini,
      fimIso: fim,
      bundle,
      unlinkedItems,
      departures,
      assignments: vistoriaSnapshot.assignments,
      inspections: vistoriaSnapshot.inspections,
      textosPadraoPassagem: [passagemTextoPadrao, PASSAGEM_TEXTO_PADRAO_DEFAULT],
    });
    if (!resultado) {
      window.alert(`Período inválido (máximo de ${RELATORIO_SERVICO_MAX_DIAS} dias).`);
      return;
    }
    setDados(resultado);
  }

  const t = dados?.totais;

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
        Gere um relatório de um período ou de um mês, com as passagens com alterações, as ocorrências, quem não
        passou ou não recebeu o serviço e quem não vistoriou as viaturas. Passagens só contam a partir de
        01/12/2026; dias ainda em andamento não entram nas faltas.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant={modo === "periodo" ? "default" : "outline"}
          onClick={() => setModo("periodo")}
        >
          Período
        </Button>
        <Button
          type="button"
          variant={modo === "mensal" ? "default" : "outline"}
          onClick={() => setModo("mensal")}
        >
          Mensal
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {modo === "periodo" ? (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium text-[hsl(var(--foreground))]">
              Data de início
              <input
                type="date"
                value={inicioIso}
                onChange={(e) => setInicioIso(e.target.value)}
                className={cn(sotFormInputClass, "w-44")}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-[hsl(var(--foreground))]">
              Data de fim
              <input
                type="date"
                value={fimIso}
                onChange={(e) => setFimIso(e.target.value)}
                className={cn(sotFormInputClass, "w-44")}
              />
            </label>
          </>
        ) : (
          <label className="flex flex-col gap-1 text-sm font-medium text-[hsl(var(--foreground))]">
            Mês
            <input
              type="month"
              value={mes}
              onChange={(e) => setMes(e.target.value)}
              className={cn(sotFormInputClass, "w-44")}
            />
          </label>
        )}
        <Button type="button" onClick={gerar}>
          Gerar relatório
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!dados}
          onClick={() => {
            if (dados) downloadRelatorioServicoPdf(dados);
          }}
        >
          Gerar PDF
        </Button>
      </div>

      {dados && t ? (
        <div className="space-y-5">
          <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
            Período: {dados.inicioPtBr} a {dados.fimPtBr}
          </p>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <SummaryCard label="Passagens registadas" value={t.passagensRegistadas} />
            <SummaryCard label="Passagens com alterações" value={t.alteracoes} />
            <SummaryCard label="Ocorrências" value={t.ocorrencias} />
            <SummaryCard label="Não passou o serviço" value={t.naoPassou} />
            <SummaryCard label="Não recebeu o serviço" value={t.naoRecebeu} />
            <SummaryCard label="Recebeu com ressalva" value={t.recebeuComRessalva} />
            <SummaryCard label="Vistorias não realizadas" value={t.vistoriasPendentes} />
            <SummaryCard label="Viaturas sem vistoria" value={t.viaturasSemVistoria} />
          </div>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">Resumo por motorista</h4>
            <Tabela
              head={["Motorista", "Não passou", "Não recebeu", "Recebeu c/ ressalva", "Dias sem vistoria", "Viaturas sem vistoria"]}
              rows={dados.resumoPorMotorista.map((r) => [
                r.motorista,
                String(r.naoPassou),
                String(r.naoRecebeu),
                String(r.recebeuComRessalva),
                String(r.diasSemVistoria),
                String(r.viaturasSemVistoria),
              ])}
              empty="Nenhuma falta registada no período."
            />
          </section>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">
              Passagens de serviço com alterações
            </h4>
            <Tabela
              head={["De → Para", "Motorista", "Texto"]}
              rows={dados.alteracoes.map((a) => [`${a.dataDe} → ${a.dataPara}`, a.motorista, a.texto])}
              empty="Nenhuma passagem com alterações no período."
            />
          </section>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">Ocorrências do período</h4>
            <Tabela
              head={["Data", "Origem", "Tipo", "Viatura", "Motorista", "Ocorrência"]}
              rows={dados.ocorrencias.map((o) => [o.data, o.origem, o.tipo, o.viatura, o.motorista, o.texto])}
              empty="Nenhuma ocorrência no período."
            />
          </section>

          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">
              Passagem de serviço não realizada
            </h4>
            <Tabela
              head={["De → Para", "Motorista", "Situação"]}
              rows={dados.faltasPassagem.map((f) => [
                `${f.dataDe} → ${f.dataPara}`,
                f.motorista,
                f.tipo === "passar" ? "Não passou o serviço" : "Não recebeu o serviço",
              ])}
              empty="Nenhuma falta de passagem ou recebimento no período."
            />
          </section>

          {dados.recebidosComRessalva.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">Recebido com ressalva</h4>
              <Tabela
                head={["De → Para", "Motorista"]}
                rows={dados.recebidosComRessalva.map((r) => [`${r.dataDe} → ${r.dataPara}`, r.motorista])}
                empty=""
              />
            </section>
          ) : null}

          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-[hsl(var(--foreground))]">Vistorias não realizadas</h4>
            <Tabela
              head={["Data", "Motorista", "Viaturas sem vistoria"]}
              rows={dados.faltasVistoria.map((f) => [f.data, f.motorista, f.placas.join(", ")])}
              empty="Nenhuma vistoria pendente no período."
            />
          </section>
        </div>
      ) : null}
    </div>
  );
}
