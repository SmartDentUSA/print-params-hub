import { Component, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { children: ReactNode; label: string };
type State = { error: Error | null };

/** Mantém o menu das áreas do CRM disponível quando somente uma aba falha. */
export class CrmTabErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(`[CRM] erro na aba ${this.props.label}`, error);
  }

  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-destructive" />
          <h2 className="mt-3 font-medium">Não foi possível abrir {this.props.label}</h2>
          <p className="mt-1 text-sm text-muted-foreground">As outras áreas do CRM continuam disponíveis. Tente abrir esta aba novamente.</p>
          <Button variant="outline" className="mt-4" onClick={() => this.setState({ error: null })}>
            <RefreshCw className="h-4 w-4" /> Tentar novamente
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default CrmTabErrorBoundary;
