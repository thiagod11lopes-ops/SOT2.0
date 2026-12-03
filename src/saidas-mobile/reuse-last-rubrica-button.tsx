import { Button } from "../components/ui/button";
import { isAuthMobileSuperuser } from "../lib/mobileMotoristaCredentials";
import { findLatestRubricaDataUrlForMotorista } from "../lib/motoristaLastRubrica";
import { useDepartures } from "../context/departures-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";

type Props = {
  motorista: string | null | undefined;
  onLoad: (dataUrl: string) => void;
  className?: string;
};

/**
 * Só na app mobile (`#/saidas`), para o login superutilizador (Thiago Lopes),
 * quando existe última rubrica digital do motorista efectivo.
 */
export function ReuseLastRubricaButton({ motorista, onLoad, className }: Props) {
  const { departures } = useDepartures();
  const { items: unlinked } = useUnlinkedOccurrences();
  if (!isAuthMobileSuperuser()) return null;
  const nome = (motorista ?? "").trim();
  if (!nome) return null;
  const last = findLatestRubricaDataUrlForMotorista({
    motorista: nome,
    departures,
    unlinkedOccurrences: unlinked,
  });
  if (!last) return null;

  return (
    <Button
      type="button"
      variant="outline"
      className={className}
      onClick={() => onLoad(last)}
      title={`Usar a última rubrica registada de ${nome}`}
    >
      Usar última rubrica
    </Button>
  );
}
