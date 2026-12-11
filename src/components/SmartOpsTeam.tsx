import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Plus, Loader2, Trash2, RefreshCw } from "lucide-react";
import { Separator } from "@/components/ui/separator";

interface TeamMember {
  id: string;
  role: string;
  nome_completo: string;
  email: string;
  whatsapp_number: string;
  piperun_owner_id: string | null;
  manychat_api_key: string | null;
  evolution_instance_name: string | null;
  evolution_api_key: string | null;
  evolution_phone: string | null;
  evolution_lid: string | null;
  evolution_base_url: string | null;
  evo_go_instance_id: string | null;
  evo_go_instance_token: string | null;
  evo_go_base_url: string | null;
  evolution_enabled: boolean | null;
  evolution_status: string | null;
  evolution_last_check_at: string | null;
  evo_go_enabled: boolean | null;
  evo_go_status: string | null;
  evo_go_last_check_at: string | null;
  messaging_provider: string | null;
  ativo: boolean;
  crm_enabled?: boolean | null;
}

const slugifyName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const EMPTY_FORM = {
  photo_url: "",
  nome_completo: "",
  email: "",
  whatsapp_number: "",
  role: "vendedor",
  piperun_owner_id: "",
  manychat_api_key: "",
  evolution_instance_name: "",
  evolution_api_key: "",
  evolution_phone: "",
  evolution_lid: "",
  evolution_base_url: "",
  evo_go_instance_id: "",
  evo_go_instance_token: "",
  evo_go_base_url: "",
  evolution_enabled: false,
  evo_go_enabled: false,
  messaging_provider: "evolution",
};

type EvolutionStatus = "open" | "connecting" | "close" | "unknown";

const STATUS_LABEL: Record<EvolutionStatus, string> = {
  open: "connected",
  connecting: "connecting",
  close: "disconnected",
  unknown: "unknown",
};

const formatCheckedAt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR") : "nunca verificado";

const ROLE_ORDER = ["vendedor", "cs", "suporte", "marketing", "distribuicao", "operacao"] as const;
const ROLE_LABEL: Record<string, string> = {
  vendedor: "Vendedores",
  cs: "Customer Success",
  suporte: "Suporte",
  marketing: "Marketing",
  distribuicao: "Distribuição",
  operacao: "Operação",
};

type LiveState = "open" | "connecting" | "close" | "unknown" | "checking" | "stale";

interface LiveEntry {
  evolution?: LiveState;
  evoGo?: LiveState;
  checkedAt?: string;
}

const LIVE_BADGE: Record<Exclude<LiveState, "stale">, { cls: string; suffix: string }> = {
  open: { cls: "bg-green-600 text-white", suffix: "conectado" },
  connecting: { cls: "bg-yellow-500 text-white", suffix: "aguardando QR" },
  close: { cls: "bg-destructive text-destructive-foreground", suffix: "desconectado" },
  unknown: { cls: "bg-muted text-muted-foreground", suffix: "sem resposta" },
  checking: { cls: "bg-muted text-muted-foreground", suffix: "verificando…" },
};

/**
 * Mostra APENAS o estado verificado ao vivo no provedor.
 * Enquanto não houver verificação nesta sessão, o estado do banco é exibido
 * como "não verificado" — nunca como conectado.
 */
function LeadRotationCell({ member }: { member: TeamMember }) {
  if (member.role !== "vendedor") {
    return <span className="text-xs text-muted-foreground">não se aplica</span>;
  }
  const ownerId = Number(member.piperun_owner_id);
  const hasOwner = Number.isFinite(ownerId) && ownerId > 0;

  if (!member.ativo) {
    return (
      <Badge variant="outline" className="text-[10px] text-muted-foreground">
        fora do rodízio · inativo
      </Badge>
    );
  }
  if (!hasOwner) {
    return (
      <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-600/40">
        fora do rodízio · sem ID PipeRun
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-600/40">
      recebendo leads
    </Badge>
  );
}

function ConnectionCell({ member, live }: { member: TeamMember; live?: LiveEntry }) {
  const hasEvolution = !!(member.evolution_instance_name && (member.evolution_enabled || member.evolution_api_key));
  const hasEvoGo = !!(member.evo_go_instance_token || member.evo_go_instance_id);

  if (!hasEvolution && !hasEvoGo) {
    return <span className="text-xs text-muted-foreground">sem integração</span>;
  }

  const render = (prefix: string, state: LiveState | undefined) => {
    if (!state || state === "stale") {
      return (
        <Badge variant="outline" className="text-[10px] text-muted-foreground">
          {prefix}: não verificado
        </Badge>
      );
    }
    const cfg = LIVE_BADGE[state];
    return <Badge className={`${cfg.cls} text-[10px]`}>{prefix}: {cfg.suffix}</Badge>;
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">
        {hasEvolution && render("Individual", live?.evolution)}
        {hasEvoGo && render("Grupos", live?.evoGo)}
      </div>
      <span className="text-[10px] text-muted-foreground">
        {live?.checkedAt
          ? `verificado ${new Date(live.checkedAt).toLocaleTimeString("pt-BR")}`
          : `último registro: ${formatCheckedAt(member.evolution_last_check_at || member.evo_go_last_check_at)}`}
      </span>
    </div>
  );
}

function EvolutionStatusBadge({ status }: { status: EvolutionStatus }) {
  if (status === "open") return <Badge className="bg-green-600 text-white text-[10px]">🟢 Conectado</Badge>;
  if (status === "connecting") return <Badge className="bg-yellow-500 text-white text-[10px]">🟡 Aguardando QR</Badge>;
  return <Badge className="bg-red-600 text-white text-[10px]">🔴 Desconectado</Badge>;
}

function WebhookInfoBlock({
  info,
  onCopy,
}: {
  info: { url: string | null; events?: string[] | null; enabled?: boolean | null } | null;
  onCopy: (t: string) => void;
}) {
  if (!info || !info.url) {
    return (
      <div className="rounded-md border border-dashed border-muted-foreground/30 p-2 text-[11px] text-muted-foreground">
        — Nenhum webhook configurado —
      </div>
    );
  }
  return (
    <div className="rounded-md border bg-muted/40 p-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Webhook configurado</p>
        {info.enabled === false ? (
          <Badge className="bg-red-600 text-white text-[10px]">🔴 desativado</Badge>
        ) : (
          <Badge className="bg-green-600 text-white text-[10px]">🟢 ativo</Badge>
        )}
      </div>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate text-[11px] font-mono">{info.url}</code>
        <Button type="button" variant="outline" size="sm" className="h-6 text-[10px] px-2" onClick={() => onCopy(info.url!)}>
          Copiar
        </Button>
      </div>
      {info.events && info.events.length > 0 && (
        <p className="text-[10px] text-muted-foreground truncate">
          <span className="font-semibold">Eventos:</span> {info.events.join(", ")}
        </p>
      )}
    </div>
  );
}

export function SmartOpsTeam() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [photoUploading, setPhotoUploading] = useState(false);
  const uploadPhoto = async (file: File) => {
    if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
      toast({ title: "Foto inválida", description: "Envie uma imagem de até 10MB.", variant: "destructive" });
      return;
    }
    setPhotoUploading(true);
    try {
      const ext = file.name.split(".").pop() || "jpg";
      const key = `team-members/${(form.email || form.nome_completo || "membro").replace(/[^a-z0-9]/gi, "_")}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("catalog-images").upload(key, file, { upsert: true, contentType: file.type });
      if (error) throw error;
      const { data } = supabase.storage.from("catalog-images").getPublicUrl(key);
      setForm((f) => ({ ...f, photo_url: data.publicUrl }));
      toast({ title: "Foto enviada", description: "Clique em salvar para confirmar." });
    } catch (e: any) {
      toast({ title: "Erro no upload", description: e.message, variant: "destructive" });
    } finally {
      setPhotoUploading(false);
    }
  };
  const { toast } = useToast();

  // Evolution state
  const [evolutionStatus, setEvolutionStatus] = useState<EvolutionStatus>("unknown");
  const [evoGoStatus, setEvoGoStatus] = useState<EvolutionStatus>("unknown");
  type WebhookInfo = { url: string | null; events?: string[] | null; enabled?: boolean | null };
  const [evolutionWebhook, setEvolutionWebhook] = useState<WebhookInfo | null>(null);
  const [evoGoWebhook, setEvoGoWebhook] = useState<WebhookInfo | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrProvider, setQrProvider] = useState<"evolution" | "evolution_go">("evolution");
  const [evoConnecting, setEvoConnecting] = useState(false);
  const [live, setLive] = useState<Record<string, LiveEntry>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  };

  useEffect(() => () => stopPolling(), []);

  const fetchMembers = async () => {
    const { data } = await supabase.from("team_members").select("*").order("role").order("nome_completo");
    setMembers((data as TeamMember[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchMembers(); }, []);

  /** Consulta o provedor de verdade (Evolution / EvoGo) e grava o resultado. */
  const verifyMember = async (m: TeamMember) => {
    const hasEvolution = !!(m.evolution_instance_name && (m.evolution_enabled || m.evolution_api_key));
    const hasEvoGo = !!(m.evo_go_instance_token || m.evo_go_instance_id);
    if (!hasEvolution && !hasEvoGo) return;

    setLive((prev) => ({
      ...prev,
      [m.id]: {
        evolution: hasEvolution ? "checking" : undefined,
        evoGo: hasEvoGo ? "checking" : undefined,
        checkedAt: prev[m.id]?.checkedAt,
      },
    }));

    const readState = (raw: unknown): LiveState => {
      const s = String(raw ?? "");
      return s === "open" || s === "connecting" || s === "close" ? s : "unknown";
    };

    let evolutionState: LiveState | undefined;
    let evoGoState: LiveState | undefined;

    if (hasEvolution) {
      try {
        const { data, error } = await supabase.functions.invoke("smart-ops-evolution-manager", {
          body: { action: "get_status", instance_name: m.evolution_instance_name, member_id: m.id },
        });
        if (error) throw error;
        evolutionState = readState(data?.state ?? data?.status);
      } catch {
        evolutionState = "unknown";
      }
    }

    if (hasEvoGo) {
      try {
        const { data, error } = await supabase.functions.invoke("smart-ops-evogo-status", {
          body: { member_id: m.id },
        });
        if (error) throw error;
        evoGoState = readState(data?.state);
      } catch {
        evoGoState = "unknown";
      }
    }

    const checkedAt = new Date().toISOString();
    setLive((prev) => ({ ...prev, [m.id]: { evolution: evolutionState, evoGo: evoGoState, checkedAt } }));

    // Só persiste estados conclusivos — "sem resposta" não vira "conectado" nem apaga histórico.
    const payload: Record<string, string> = {};
    if (evolutionState && evolutionState !== "unknown") {
      payload.evolution_status = STATUS_LABEL[evolutionState as EvolutionStatus];
      payload.evolution_last_check_at = checkedAt;
    }
    if (evoGoState && evoGoState !== "unknown") {
      payload.evo_go_status = STATUS_LABEL[evoGoState as EvolutionStatus];
      payload.evo_go_last_check_at = checkedAt;
    }
    if (Object.keys(payload).length > 0) {
      await supabase.from("team_members").update(payload as never).eq("id", m.id);
      setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...payload } as TeamMember : x)));
    }
  };

  const verifyAll = async (list?: TeamMember[]) => {
    const target = (list ?? members).filter((m) => m.ativo);
    if (target.length === 0) return;
    setCheckingAll(true);
    const queue = [...target];
    const worker = async () => {
      while (queue.length) {
        const next = queue.shift();
        if (next) await verifyMember(next);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setCheckingAll(false);
  };

  // Verificação automática ao abrir a tela — evita status fantasma do banco.
  const autoCheckedRef = useRef(false);
  useEffect(() => {
    if (loading || autoCheckedRef.current || members.length === 0) return;
    autoCheckedRef.current = true;
    verifyAll(members);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, members.length]);

  const openAdd = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM });
    setEvolutionStatus("unknown");
    setEvoGoStatus("unknown");
    setEvolutionWebhook(null);
    setEvoGoWebhook(null);
    setDialogOpen(true);
  };
  const openEdit = (m: TeamMember) => {
    setEditing(m);
    setForm({
      photo_url: (m as any).photo_url || "",
      nome_completo: m.nome_completo,
      email: m.email,
      whatsapp_number: m.whatsapp_number,
      role: m.role,
      piperun_owner_id: m.piperun_owner_id || "",
      manychat_api_key: m.manychat_api_key || "",
      evolution_instance_name: m.evolution_instance_name || "",
      evolution_api_key: m.evolution_api_key || "",
      evolution_phone: m.evolution_phone || "",
      evolution_lid: m.evolution_lid || "",
      evolution_base_url: m.evolution_base_url || "",
      evo_go_instance_id: m.evo_go_instance_id || "",
      evo_go_instance_token: m.evo_go_instance_token || "",
      evo_go_base_url: m.evo_go_base_url || "",
      evolution_enabled: m.evolution_enabled === true,
      evo_go_enabled: m.evo_go_enabled === true,
      messaging_provider: m.messaging_provider || "evolution",
    });
    setEvolutionStatus("unknown");
    setEvoGoStatus("unknown");
    setEvolutionWebhook(null);
    setEvoGoWebhook(null);
    setDialogOpen(true);
    // Fetch Evolution status
    if (m.evolution_instance_name) {
      fetchEvolutionStatus(m.id, m.evolution_instance_name);
      fetchEvolutionWebhook(m.id);
    }
    if (m.evo_go_instance_token || m.evo_go_instance_id) {
      fetchEvoGoStatus(m.id);
    }
  };

  /** Persiste o status de conexão do provedor — é ele que habilita o modo dual no router. */
  const persistStatus = async (memberId: string, provider: "evolution" | "evo_go", state: EvolutionStatus) => {
    if (!memberId) return;
    const payload =
      provider === "evolution"
        ? { evolution_status: STATUS_LABEL[state], evolution_last_check_at: new Date().toISOString() }
        : { evo_go_status: STATUS_LABEL[state], evo_go_last_check_at: new Date().toISOString() };
    await supabase.from("team_members").update(payload).eq("id", memberId);
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, ...payload } : m)));
  };

  const fetchEvolutionStatus = async (memberId: string, instanceName: string) => {
    try {
      const { data, error } = await supabase.functions.invoke("smart-ops-evolution-manager", {
        body: { action: "get_status", instance_name: instanceName, member_id: memberId },
      });
      if (error) throw error;
      const state = (data?.state || data?.status || "close") as string;
      if (state === "open" || state === "connecting" || state === "close") {
        setEvolutionStatus(state);
        persistStatus(memberId, "evolution", state);
      } else {
        setEvolutionStatus("unknown");
      }
    } catch {
      setEvolutionStatus("close");
      persistStatus(memberId, "evolution", "close");
    }
  };

  const fetchEvoGoStatus = async (memberId: string) => {
    try {
      const { data, error } = await supabase.functions.invoke("smart-ops-evogo-status", {
        body: { member_id: memberId },
      });
      if (error) throw error;
      const state = (data?.state || "close") as string;
      if (state === "open" || state === "connecting" || state === "close") {
        setEvoGoStatus(state);
        persistStatus(memberId, "evo_go", state);
      } else {
        setEvoGoStatus("unknown");
      }
      setEvoGoWebhook({
        url: data?.webhook_url ?? null,
        events: data?.webhook_events ?? null,
        enabled: data?.webhook_enabled ?? null,
      });
    } catch {
      setEvoGoStatus("close");
      setEvoGoWebhook(null);
    }
  };

  const fetchEvolutionWebhook = async (memberId: string) => {
    try {
      const { data, error } = await supabase.functions.invoke("smart-ops-evolution-webhook-info", {
        body: { member_id: memberId },
      });
      if (error) throw error;
      setEvolutionWebhook({
        url: data?.webhook_url ?? null,
        events: data?.webhook_events ?? null,
        enabled: data?.webhook_enabled ?? null,
      });
    } catch {
      setEvolutionWebhook(null);
    }
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "URL copiada" });
    } catch {
      toast({ title: "Falha ao copiar", variant: "destructive" });
    }
  };

  const handleNameChange = (value: string) => {
    setForm((f) => ({
      ...f,
      nome_completo: value,
      evolution_instance_name: f.evolution_instance_name || slugifyName(value),
    }));
  };

  const connectWhatsApp = async () => {
    // 1. Garantir instance_name (auto-slug do nome)
    let instanceName = form.evolution_instance_name?.trim() || "";
    if (!instanceName) {
      if (!form.nome_completo?.trim()) {
        toast({ title: "Preencha o nome do membro antes", variant: "destructive" });
        return;
      }
      instanceName = slugifyName(form.nome_completo);
      setForm((f) => ({ ...f, evolution_instance_name: instanceName }));
      // Persiste imediatamente se já existe membro
      if (editing?.id) {
        await supabase
          .from("team_members")
          .update({ evolution_instance_name: instanceName })
          .eq("id", editing.id);
      }
    }

    const memberId = editing?.id || null;
    stopPolling();
    setQrSrc(null);
    setQrError(null);
    setEvoConnecting(true);
    setQrProvider("evolution");
    setQrModalOpen(true);

    try {
      // 2. Chamada com action: get_qr
      const { data, error } = await supabase.functions.invoke(
        "smart-ops-evolution-manager",
        { body: { action: "get_qr", instance_name: instanceName, member_id: memberId } },
      );
      if (error) throw error;

      // 3. Tratamento da resposta
      const state = data?.state as string | undefined;
      const qrcode = data?.qrcode as string | undefined;

      if (state === "open") {
        setEvolutionStatus("open");
        setEvoConnecting(false);
        setQrModalOpen(false);
        toast({ title: "✅ WhatsApp já conectado!" });
        return;
      }

      if (qrcode) {
        const src = qrcode.startsWith("data:") ? qrcode : `data:image/png;base64,${qrcode}`;
        setQrSrc(src);
        setEvolutionStatus("connecting");

        // 5. Polling get_status (3s, máx 5min)
        const startedAt = Date.now();
        pollingRef.current = setInterval(async () => {
          if (Date.now() - startedAt > 5 * 60 * 1000) {
            stopPolling();
            setEvoConnecting(false);
            toast({
              title: "Tempo esgotado",
              description: "QR expirou. Gere um novo.",
              variant: "destructive",
            });
            return;
          }
          try {
            const { data: stData } = await supabase.functions.invoke(
              "smart-ops-evolution-manager",
              { body: { action: "get_status", instance_name: instanceName, member_id: memberId } },
            );
            if (stData?.state === "open") {
              stopPolling();
              setEvolutionStatus("open");
              setEvoConnecting(false);
              setQrModalOpen(false);
              toast({ title: "✅ WhatsApp conectado!" });
            }
          } catch {/* keep polling */}
        }, 3000);
      } else {
        setQrError(
          `Não foi possível gerar o QR agora. A Evolution não respondeu ao /instance/connect. ` +
            `Tente novamente em alguns segundos. Debug: ${JSON.stringify(data?.debug ?? data)}`,
        );
        setEvoConnecting(false);
      }
    } catch (err) {
      setEvoConnecting(false);
      setQrError(`Erro ao conectar: ${String(err)}`);
    }
  };

  /** QR do EvolutionGO (wuzapi, :8081) — abre no mesmo modal. */
  const connectEvoGo = async () => {
    const memberId = editing?.id || null;
    const token = form.evo_go_instance_token?.trim();
    if (!memberId && !token) {
      toast({ title: "Informe o Instance Token do EvoGo antes", variant: "destructive" });
      return;
    }
    stopPolling();
    setQrSrc(null);
    setQrError(null);
    setEvoConnecting(true);
    setQrProvider("evolution_go");
    setQrModalOpen(true);
    try {
      const { data, error } = await supabase.functions.invoke("smart-ops-evogo-qr", {
        body: {
          member_id: memberId,
          instance_token: token || undefined,
          base_url: form.evo_go_base_url?.trim() || undefined,
        },
      });
      if (error) throw error;

      if (data?.state === "open") {
        setEvoGoStatus("open");
        setEvoConnecting(false);
        setQrModalOpen(false);
        if (memberId) persistStatus(memberId, "evo_go", "open");
        toast({ title: "✅ EvolutionGO já conectado!" });
        return;
      }

      const qrcode = data?.qrcode as string | undefined;
      if (qrcode) {
        setQrSrc(qrcode.startsWith("data:") ? qrcode : `data:image/png;base64,${qrcode}`);
        setEvoGoStatus("connecting");
        const startedAt = Date.now();
        pollingRef.current = setInterval(async () => {
          if (Date.now() - startedAt > 5 * 60 * 1000) {
            stopPolling();
            setEvoConnecting(false);
            toast({ title: "Tempo esgotado", description: "QR expirou. Gere um novo.", variant: "destructive" });
            return;
          }
          if (!memberId) return;
          try {
            const { data: st } = await supabase.functions.invoke("smart-ops-evogo-status", {
              body: { member_id: memberId },
            });
            if (st?.state === "open") {
              stopPolling();
              setEvoGoStatus("open");
              setEvoConnecting(false);
              setQrModalOpen(false);
              persistStatus(memberId, "evo_go", "open");
              toast({ title: "✅ EvolutionGO conectado!" });
            }
          } catch {/* keep polling */}
        }, 3000);
      } else {
        setQrError(`QR do EvoGo não retornado. Debug: ${JSON.stringify(data?.debug ?? data)}`);
        setEvoConnecting(false);
      }
    } catch (err) {
      setEvoConnecting(false);
      setQrError(`Erro ao conectar EvoGo: ${String(err)}`);
    }
  };

  const handleSave = async () => {
    // validação de campos obrigatórios
    const faltando: string[] = [];
    if (!form.nome_completo?.trim()) faltando.push("Nome completo");
    if (!form.email?.trim()) faltando.push("E-mail");
    if (!form.whatsapp_number?.trim()) faltando.push("WhatsApp");
    if (faltando.length) {
      toast({ title: "Campos obrigatórios", description: faltando.join(", "), variant: "destructive" });
      return;
    }
    const nullify = (v: string) => (v && v.trim() ? v.trim() : null);
    const evolutionBaseUrl = form.evolution_base_url?.trim() || "http://82.25.75.61:8080";
    const evoGoBaseUrl = form.evo_go_base_url?.trim() || "http://82.25.75.61:8081";
    const payload = {
      ...form,
      nome_completo: form.nome_completo.trim(),
      email: form.email.trim().toLowerCase(),
      whatsapp_number: form.whatsapp_number.trim(),
      evolution_base_url: evolutionBaseUrl,
      evo_go_base_url: evoGoBaseUrl,
      photo_url: nullify(form.photo_url) as any,
      piperun_owner_id: nullify(form.piperun_owner_id) as any,
      manychat_api_key: nullify(form.manychat_api_key) as any,
      evolution_instance_name: nullify(form.evolution_instance_name) as any,
      evolution_api_key: nullify(form.evolution_api_key) as any,
      evolution_phone: nullify(form.evolution_phone) as any,
      evolution_lid: nullify(form.evolution_lid) as any,
      evo_go_instance_id: nullify(form.evo_go_instance_id) as any,
      evo_go_instance_token: nullify(form.evo_go_instance_token) as any,
    };
    const describeError = (message: string) => {
      if (/duplicate key|already exists/i.test(message) && /email/i.test(message)) {
        return "Já existe um membro com esse e-mail (pode estar inativo). Edite o existente ou use outro e-mail.";
      }
      if (/row-level security|permission denied/i.test(message)) {
        return "Sem permissão: apenas administradores podem cadastrar membros.";
      }
      return message;
    };
    if (editing) {
      const { error } = await supabase.from("team_members").update(payload).eq("id", editing.id);
      if (error) {
        console.error("[team_members] update failed", error);
        toast({ title: "Erro ao salvar", description: describeError(error.message), variant: "destructive" });
        return;
      }
    } else {
      const { error } = await supabase.from("team_members").insert(payload);
      if (error) {
        console.error("[team_members] insert failed", error);
        toast({ title: "Erro ao salvar", description: describeError(error.message), variant: "destructive" });
        return;
      }
    }
    setDialogOpen(false);
    fetchMembers();
    toast({ title: editing ? "Membro atualizado" : "Membro adicionado" });
  };

  const toggleAtivo = async (m: TeamMember) => {
    await supabase.from("team_members").update({ ativo: !m.ativo }).eq("id", m.id);
    fetchMembers();
  };

  /** Habilita a pessoa a entrar no CRM (/crm) e ver os próprios negócios; mesmo campo da aba Vendedores do CRM. */
  const toggleCrm = async (m: TeamMember, enabled: boolean) => {
    setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, crm_enabled: enabled } : x)));
    const { error } = await supabase.from("team_members").update({ crm_enabled: enabled } as never).eq("id", m.id);
    if (error) {
      setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, crm_enabled: !enabled } : x)));
      toast({ title: "Não foi possível alterar o acesso ao CRM", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: enabled ? `${m.nome_completo} agora usa o CRM` : `${m.nome_completo} não entra mais no CRM` });
  };

  const [deleteTarget, setDeleteTarget] = useState<TeamMember | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"todos" | "ativos" | "inativos">("todos");
  const [connFilter, setConnFilter] = useState<"todos" | "conectados" | "desconectados">("todos");

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from("team_members").delete().eq("id", deleteTarget.id);
    setDeleting(false);
    if (error) {
      const isFk = /foreign key|violates|referenced/i.test(error.message);
      toast({
        title: isFk ? "Não é possível excluir" : "Erro ao excluir",
        description: isFk
          ? "Este membro tem registros vinculados (deals, leads, etc). Desative-o em vez de excluir."
          : error.message,
        variant: "destructive",
      });
      return;
    }
    toast({ title: "Membro excluído" });
    setDeleteTarget(null);
    fetchMembers();
  };

  const isConnected = (m: TeamMember) => {
    const l = live[m.id];
    return l?.evolution === "open" || l?.evoGo === "open";
  };

  const visibleMembers = members.filter((m) => {
    if (statusFilter === "ativos" && !m.ativo) return false;
    if (statusFilter === "inativos" && m.ativo) return false;
    if (connFilter === "conectados" && !isConnected(m)) return false;
    if (connFilter === "desconectados" && isConnected(m)) return false;
    return true;
  });

  const grouped = visibleMembers.reduce<Record<string, TeamMember[]>>((acc, m) => {
    const key = ROLE_ORDER.includes(m.role as (typeof ROLE_ORDER)[number]) ? m.role : "suporte";
    (acc[key] ||= []).push(m);
    return acc;
  }, {});

  const rolesWithMembers = ROLE_ORDER.filter((r) => grouped[r]?.length);

  if (loading) return <div className="text-center py-12 text-muted-foreground">Carregando equipe...</div>;

  return (
    <>
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Equipe Smart Ops</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Conexões verificadas ao vivo em cada provedor (Evolution / EvoGo) — não é o valor salvo no banco.
          </p>
        </div>
        <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => verifyAll()} disabled={checkingAll}>
          <RefreshCw className={`w-4 h-4 mr-1 ${checkingAll ? "animate-spin" : ""}`} />
          {checkingAll ? "Verificando..." : "Verificar conexões"}
        </Button>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button size="sm" onClick={openAdd}><Plus className="w-4 h-4 mr-1" /> Adicionar</Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editing ? "Editar Membro" : "Novo Membro"}</DialogTitle>
              <DialogDescription>Configure dados pessoais e credenciais de mensageria (WhatsApp, Evolution API e Evolution GO).</DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="dados" className="mt-2">
              <TabsList className="w-full">
                <TabsTrigger value="dados" className="flex-1">Dados do membro</TabsTrigger>
                <TabsTrigger value="wa" className="flex-1">WhatsApp individual</TabsTrigger>
                <TabsTrigger value="grupos" className="flex-1">Grupos (EvoGo)</TabsTrigger>
              </TabsList>
              <TabsContent value="dados" className="space-y-4 pt-2">
              <div className="flex items-center gap-4">
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-full border bg-muted flex items-center justify-center">
                  {form.photo_url ? <img src={form.photo_url} alt="Foto do membro" className="h-full w-full object-cover" /> : <span className="text-xs text-muted-foreground">Sem foto</span>}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="team-photo" className="cursor-pointer"><span className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-accent">{photoUploading ? "Enviando..." : "Enviar foto"}</span></Label>
                  <input id="team-photo" type="file" accept="image/*" className="sr-only" disabled={photoUploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPhoto(f); e.target.value = ""; }} />
                  {form.photo_url && <Button type="button" variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, photo_url: "" }))}>Remover foto</Button>}
                </div>
              </div>
              <div><Label>Nome Completo</Label><Input value={form.nome_completo} onChange={(e) => handleNameChange(e.target.value)} /></div>
              <div><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              <div><Label>WhatsApp (+55...)</Label><Input value={form.whatsapp_number} onChange={(e) => setForm({ ...form, whatsapp_number: e.target.value })} placeholder="+5511999999999" /></div>
              <div><Label>ID Vendedor Piperun</Label><Input value={form.piperun_owner_id} onChange={(e) => setForm({ ...form, piperun_owner_id: e.target.value })} placeholder="Ex: 12345" /></div>
              <div>
                <Label>Função</Label>
                <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="vendedor">Vendedor</SelectItem>
                    <SelectItem value="cs">CS</SelectItem>
                    <SelectItem value="suporte">Suporte</SelectItem>
                    <SelectItem value="marketing">Marketing</SelectItem>
                    <SelectItem value="distribuicao">Distribuição</SelectItem>
                    <SelectItem value="operacao">Operação</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Separator className="my-2" />
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Configurações ManyChat</p>
              <div><Label>API Key ManyChat</Label><Input type="password" value={form.manychat_api_key} onChange={(e) => setForm({ ...form, manychat_api_key: e.target.value })} placeholder="Bearer token do ManyChat" /></div>
              </TabsContent>

              <TabsContent value="wa" className="space-y-4 pt-2">
              {form.evolution_enabled && form.evo_go_enabled && evolutionStatus === "open" && evoGoStatus === "open" && (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2 text-[11px] leading-relaxed">
                  <p className="font-semibold">Modo dual ativo</p>
                  <p>Evolution API: mensagens individuais</p>
                  <p>EvolutionGO: grupos</p>
                  <p className="text-muted-foreground">Sem fallback automático — cada função fica presa ao seu provedor.</p>
                </div>
              )}
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Evolution API — mensagens individuais</p>
                <EvolutionStatusBadge status={evolutionStatus} />
              </div>
              <div className="flex items-center justify-between rounded-md border p-2">
                <div>
                  <Label className="text-xs">Integração ativada</Label>
                  <p className="text-[10px] text-muted-foreground">
                    Última verificação: {formatCheckedAt(editing?.evolution_last_check_at)}
                  </p>
                </div>
                <Switch
                  checked={!!form.evolution_enabled}
                  onCheckedChange={(v) => setForm({ ...form, evolution_enabled: v })}
                />
              </div>
              <div>
                <Label>Nome da Instância</Label>
                <Input
                  value={form.evolution_instance_name}
                  onChange={(e) => setForm({ ...form, evolution_instance_name: e.target.value })}
                  placeholder="janaina_santos"
                />
              </div>
              <div>
                <Label>API Key da Instância</Label>
                <Input
                  type="password"
                  value={form.evolution_api_key}
                  onChange={(e) => setForm({ ...form, evolution_api_key: e.target.value })}
                  placeholder="Apikey única da instância (ex: EDCEEC67FA93-...)"
                />
              </div>
              <div>
                <Label>Telefone Conectado</Label>
                <Input
                  value={form.evolution_phone}
                  onChange={(e) => setForm({ ...form, evolution_phone: e.target.value.replace(/\D/g, "") })}
                  placeholder="5516997501531"
                />
              </div>
              <div>
                <Label>LID do Bot</Label>
                <Input
                  value={form.evolution_lid}
                  onChange={(e) => setForm({ ...form, evolution_lid: e.target.value })}
                  placeholder="98908885786860@lid"
                />
              </div>
              <div>
                <Label>Base URL</Label>
                <Input
                  value={form.evolution_base_url}
                  onChange={(e) => setForm({ ...form, evolution_base_url: e.target.value })}
                  placeholder="http://82.25.75.61:8080"
                />
              </div>
              <p className="text-[11px] text-muted-foreground -mt-2">
                Sem esses campos preenchidos, o disparo cai na apikey global e a Evolution rejeita com HTTP 400 "Timed Out".
              </p>
              <WebhookInfoBlock info={evolutionWebhook} onCopy={copyToClipboard} />
              <div>
                <Label>Provedor de mensagens</Label>
                <Select value={form.messaging_provider} onValueChange={(v) => setForm({ ...form, messaging_provider: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="evolution">Evolution API</SelectItem>
                    <SelectItem value="evolution_go">Evolution GO</SelectItem>
                    <SelectItem value="manychat">ManyChat</SelectItem>
                    <SelectItem value="none">Manual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button variant="outline" onClick={connectWhatsApp} disabled={evoConnecting} className="w-full">
                📱 {evoConnecting ? "Conectando..." : "Conectar WhatsApp"}
              </Button>
              </TabsContent>

              <TabsContent value="grupos" className="space-y-4 pt-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">EvolutionGO — grupos</p>
                <button
                  type="button"
                  onClick={() => editing && fetchEvoGoStatus(editing.id)}
                  className="cursor-pointer"
                  title="Clique para re-verificar"
                >
                  <EvolutionStatusBadge status={evoGoStatus} />
                </button>
              </div>
              <div className="flex items-center justify-between rounded-md border p-2">
                <div>
                  <Label className="text-xs">Integração ativada</Label>
                  <p className="text-[10px] text-muted-foreground">
                    Última verificação: {formatCheckedAt(editing?.evo_go_last_check_at)}
                  </p>
                </div>
                <Switch
                  checked={!!form.evo_go_enabled}
                  onCheckedChange={(v) => setForm({ ...form, evo_go_enabled: v })}
                />
              </div>
              <div>
                <Label>Instance ID</Label>
                <Input
                  value={form.evo_go_instance_id}
                  onChange={(e) => setForm({ ...form, evo_go_instance_id: e.target.value })}
                  placeholder="ID da instância no EvoGo"
                />
              </div>
              <div>
                <Label>Instance Token</Label>
                <Input
                  type="password"
                  value={form.evo_go_instance_token}
                  onChange={(e) => setForm({ ...form, evo_go_instance_token: e.target.value })}
                  placeholder="Token da instância EvoGo"
                />
              </div>
              <div>
                <Label>Base URL</Label>
                <Input
                  value={form.evo_go_base_url}
                  onChange={(e) => setForm({ ...form, evo_go_base_url: e.target.value })}
                  placeholder="http://82.25.75.61:8081"
                />
              </div>
              <WebhookInfoBlock info={evoGoWebhook} onCopy={copyToClipboard} />
              <Button variant="outline" onClick={connectEvoGo} disabled={evoConnecting} className="w-full">
                📱 {evoConnecting ? "Conectando..." : "Conectar WhatsApp (EvoGo)"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  const base = (form.evo_go_base_url?.trim() || "http://82.25.75.61:8081").replace(/\/$/, "");
                  const id = form.evo_go_instance_id?.trim();
                  window.open(id ? `${base}/manager/instances/${id}/settings` : `${base}/manager`, "_blank", "noopener,noreferrer");
                }}
                className="w-full text-xs"
              >
                Abrir manager do EvoGo
              </Button>
              </TabsContent>
            </Tabs>
            <Button onClick={handleSave} className="w-full">Salvar</Button>
          </DialogContent>
        </Dialog>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center gap-4 mb-4">
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Situação</p>
            <ToggleGroup
              type="single"
              size="sm"
              value={statusFilter}
              onValueChange={(v) => v && setStatusFilter(v as typeof statusFilter)}
            >
              <ToggleGroupItem value="todos" className="text-xs px-3">Todos</ToggleGroupItem>
              <ToggleGroupItem value="ativos" className="text-xs px-3">Ativos</ToggleGroupItem>
              <ToggleGroupItem value="inativos" className="text-xs px-3">Desativados</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Conexão WhatsApp (verificada)</p>
            <ToggleGroup
              type="single"
              size="sm"
              value={connFilter}
              onValueChange={(v) => v && setConnFilter(v as typeof connFilter)}
            >
              <ToggleGroupItem value="todos" className="text-xs px-3">Todos</ToggleGroupItem>
              <ToggleGroupItem value="conectados" className="text-xs px-3">Conectados</ToggleGroupItem>
              <ToggleGroupItem value="desconectados" className="text-xs px-3">Não conectados</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <span className="text-xs text-muted-foreground ml-auto">
            {visibleMembers.length} de {members.length} membros
          </span>
        </div>

        {rolesWithMembers.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">Nenhum membro com os filtros selecionados.</p>
        ) : (
          <Accordion type="multiple" className="space-y-2">
            {rolesWithMembers.map((role) => {
              const list = grouped[role];
              const ativos = list.filter((m) => m.ativo).length;
              const conectados = list.filter(isConnected).length;
              return (
                <AccordionItem key={role} value={role} className="border rounded-md px-3">
                  <AccordionTrigger className="hover:no-underline py-3">
                    <div className="flex flex-1 items-center justify-between gap-3 pr-2">
                      <span className="text-sm font-semibold">{ROLE_LABEL[role] || role}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px]">{list.length} membros</Badge>
                        <Badge variant="outline" className="text-[10px]">{ativos} ativos</Badge>
                        <Badge variant="outline" className="text-[10px]">{conectados} conectados</Badge>
                      </div>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Membro</TableHead>
                          <TableHead>WhatsApp</TableHead>
                          <TableHead>Conexão WhatsApp</TableHead>
                          <TableHead>Distribuidor de leads</TableHead>
                          <TableHead className="w-24">Habilitar CRM</TableHead>
                          <TableHead className="w-20">Ativo</TableHead>
                          <TableHead className="w-32 text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {list.map((m) => (
                          <TableRow key={m.id}>
                            <TableCell>
                              <div className="font-medium">{m.nome_completo}</div>
                              <div className="text-xs text-muted-foreground">{m.email}</div>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{m.whatsapp_number || "—"}</TableCell>
                            <TableCell><ConnectionCell member={m} live={live[m.id]} /></TableCell>
                            <TableCell><LeadRotationCell member={m} /></TableCell>
                            <TableCell>
                              <Switch aria-label={`Habilitar CRM para ${m.nome_completo}`} checked={m.ativo && m.crm_enabled === true} disabled={!m.ativo}
                                title={m.ativo ? "Entra no CRM e vê os próprios negócios" : "Ative o membro para habilitar o CRM"}
                                onCheckedChange={(v) => toggleCrm(m, v)} />
                            </TableCell>
                            <TableCell><Switch checked={m.ativo} onCheckedChange={() => toggleAtivo(m)} /></TableCell>
                            <TableCell className="text-right space-x-1">
                              <Button variant="ghost" size="sm" onClick={() => openEdit(m)}>Editar</Button>
                              <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(m)} title="Excluir membro">
                                <Trash2 className="w-3.5 h-3.5 text-destructive" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        )}
      </CardContent>
    </Card>

    {/* Evolution QR Dialog */}
    <Dialog
      open={qrModalOpen}
      onOpenChange={(open) => {
        setQrModalOpen(open);
        if (!open) {
          stopPolling();
          setEvoConnecting(false);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {qrProvider === "evolution_go" ? "Conectar WhatsApp EvolutionGO (grupos)" : "Conectar WhatsApp Evolution"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-center">
          {qrSrc ? (
            <>
              <img src={qrSrc} width={256} height={256} alt="QR WhatsApp" className="mx-auto" />
              <p className="text-sm text-muted-foreground">
                Escaneie com o WhatsApp do número <span className="font-mono">{form.whatsapp_number}</span>
              </p>
              <p className="text-xs text-muted-foreground">Aguardando confirmação… (até 5min)</p>
            </>
          ) : qrError ? (
            <p className="text-destructive text-sm break-all py-6">{qrError}</p>
          ) : (
            <div className="flex items-center justify-center gap-2 py-12">
              <Loader2 className="animate-spin h-4 w-4" />
              <span className="text-sm text-muted-foreground">Gerando QR code...</span>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>


    <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Excluir membro?</AlertDialogTitle>
          <AlertDialogDescription>
            Tem certeza que deseja excluir <strong>{deleteTarget?.nome_completo}</strong>? Esta ação não pode ser desfeita.
            Se o membro tiver deals ou leads vinculados, prefira desativá-lo.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={handleDelete} disabled={deleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
            {deleting ? "Excluindo..." : "Excluir"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
