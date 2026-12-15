import { useEffect, useState } from "react";
import { Search, UserCircle, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ccCall, type CcProfessional } from "./api";

const GROUPS = [["todos", "Todos"], ["kol", "KOLs"], ["profissional", "Profissionais"], ["beyond", "BEYOND DIGITAL"]] as const;

/** Busca unificada no cadastro central: uma pessoa aparece uma vez, mesmo estando em várias bases. */
export function ProfessionalPicker({ excludeIds, onPick }: { excludeIds: string[]; onPick: (p: CcProfessional) => void }) {
  const [group, setGroup] = useState<string>("todos");
  const [q, setQ] = useState("");
  const [list, setList] = useState<CcProfessional[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      ccCall<{ professionals: CcProfessional[] }>({ action: "professionals_search", q, group })
        .then((r) => { if (alive) { setList(r.professionals); setError(null); } })
        .catch((e) => { if (alive) setError(e.message); })
        .finally(() => { if (alive) setLoading(false); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q, group]);

  const shown = list.filter((p) => !excludeIds.includes(p.lead_id));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Base de profissionais">
        {GROUPS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={group === key} onClick={() => setGroup(key)}
            className={`rounded-full border px-3 py-1 text-xs transition-colors ${group === key ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Buscar profissional" placeholder="Buscar por nome, CRO, especialidade ou cidade" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
        {loading && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando…</p>}
        {!loading && !shown.length && !error && <p className="text-xs text-muted-foreground">Nenhum profissional encontrado no cadastro.</p>}
        {shown.map((p) => (
          <button key={p.lead_id} type="button" onClick={() => onPick(p)} className="flex w-full items-center gap-3 rounded-md border bg-card p-2 text-left hover:border-primary">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted">
              {p.photo_url ? <img src={p.photo_url} alt="" className="h-full w-full object-cover" /> : <UserCircle className="h-6 w-6 text-muted-foreground" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{p.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{[p.specialty, p.cro ? `CRO ${p.cro}` : "", [p.city, p.state].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "Sem dados profissionais"}</span>
            </span>
            <span className="flex shrink-0 flex-wrap justify-end gap-1">{p.origins.map((o) => <Badge key={o} variant="secondary" className="text-[10px]">{o}</Badge>)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
