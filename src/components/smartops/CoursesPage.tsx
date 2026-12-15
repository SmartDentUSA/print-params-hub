import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { ChevronDown, GraduationCap, Loader2, Pencil, Plus, UserCircle, Star, Eye, MessageCircle, Link2, BookOpen, Stethoscope } from "lucide-react";
import { ClinicalCasesDialog } from "@/components/clinical-cases/ClinicalCasesPanel";
import CoursesProfessionalProfile from "./CoursesProfessionalProfile";
import ProfessionalCoursesModal from "./courses/ProfessionalCoursesModal";
import ShareCoursePortalDialog from "./courses/ShareCoursePortalDialog";
import { getCourseStatusBadge } from "@/lib/courseStatusBadge";
import { normalizeInstructorName } from "@/lib/instructorNameMatch";
import { cn } from "@/lib/utils";
import { fetchPurchaseSummaries, EMPTY_SUMMARY, type PurchaseSummary } from "@/hooks/useProfessionalPurchaseSummary";
import ProfessionalKolCardStats from "./ProfessionalKolCardStats";
import ProfessionalCourseLeadStats from "./ProfessionalCourseLeadStats";
import { fetchProfessionalCourseLeads, type ProfessionalCourseLeads } from "@/lib/professionalCourseLeads";
import KolPhonePendingDialog, { useKolPhonePending } from "./courses/KolPhonePendingDialog";
import KolCommissionDefaultsDialog from "./courses/KolCommissionDefaultsDialog";
import KolContestationsDialog from "./courses/KolContestationsDialog";
import KolEventAgendaDialog from "./courses/KolEventAgendaDialog";
import { sanitizeEquipmentLabel } from "@/utils/equipmentLabel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BeyondDigitalWorkspace } from "./events/BeyondDigitalAdmin";

function fmtBRL(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-BR");
}


function formatClienteDesde(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { month: "short", year: "numeric" });
}

function avgRating(p: { prof_rating_quality: number | null; prof_rating_price: number | null; prof_rating_value: number | null }): number {
  const vals = [p.prof_rating_quality, p.prof_rating_price, p.prof_rating_value].filter((v): v is number => typeof v === "number" && v > 0);
  if (vals.length === 0) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function StarRating({ value }: { value: number }) {
  const full = Math.round(value);
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={`w-3.5 h-3.5 ${i <= full ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`} />
      ))}
      <span className="ml-1 text-xs text-muted-foreground">{value > 0 ? value.toFixed(1) : "—"}</span>
    </div>
  );
}

type Professional = {
  id: string;
  nome: string | null;
  email: string | null;
  area_atuacao: string | null;
  especialidade: string | null;
  prof_photo_url: string | null;
  prof_cro: string | null;
  prof_course_platform: string | null;
  prof_updated_at: string | null;
  created_at: string | null;
  equip_scanner: string | null;
  equip_scanner_bancada: string | null;
  equip_impressora: string | null;
  equip_cad: string | null;
  prof_rating_quality: number | null;
  prof_rating_price: number | null;
  prof_rating_value: number | null;
  prof_wa_ddi?: string | null;
  prof_wa_number?: string | null;
  prof_kol_form_ids?: { id: string; name: string }[] | null;
  prof_kol_coupons?: { code: string; active_from?: string | null; active_to?: string | null }[] | null;
  /** Regras de comissionamento (produto, subcategoria ou categoria) do KOL. */
  prof_kol_commissions?: Record<string, any>[] | null;
};


type CourseStats = { total: number; ativos: number; realizados: number; views: number; interested: number };

type ProfCourseRow = {
  id: string;
  producer_lead_id: string;
  title: string;
  status: string | null;
  modality: string | null;
  start_date: string | null;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  enrolled_count: number | null;
  max_students: number | null;
  views_count: number | null;
  interested_count: number | null;
};

// Classificação de equipamentos a partir de deals ganhos (espelha smart-ops-backfill-equipment-from-deals).
const ACCESSORY_RE = /\b(painel\s+lcd|tela\s+lcd|teflon|fep|nfep|pelicula|película|filme|filtro|fonte|placa\s+m[ãa]e|cabo|adesivo|parafuso|kit\s+(?:de\s+)?(?:reposi[çc][ãa]o|manuten[çc][ãa]o|limpeza)|reposi[çc][ãa]o|manuten[çc][ãa]o|spare|cartucho|bandeja|plataforma\s+de?\s+constru[çc][ãa]o|build\s*plate|vat|cuba|elastico|elástico|bombinha|seringa|ponta|broca|garantia|extensao|extensão|treinamento|curso|aula|consultoria|servi[çc]o|frete|instala[çc][ãa]o)\b/i;
const SCANNER_RE = /\b(medit\s*i[567]00|i500|i600|i700|ino\s*[12]00(?:\s*plus)?|aoralscan\s*\d?|trios\s*\d|itero|primescan|panda\s*p\d|launca\s*\w*|runyes|shining\s*\w*|emerald)\b/i;
const IMPRESSORA_RE = /\b(halot\s*(?:one|mage|max|sky|ray)[\w\s\-]*|elegoo\s+(?:mars|saturn|jupiter)\s*\d?\s*(?:ultra|pro|plus|s|m|max)?|mars\s*\d\s*(?:ultra|pro)?|saturn\s*\d\s*(?:ultra|pro|s)?|phrozen\s+(?:sonic|mighty|shuffle)[\w\s\-]*|sonic\s+(?:mini|mighty|xl)[\w\s\-]*|anycubic\s+(?:photon|mono)[\w\s\-]*|miicraft[\w\s\-]*|rayshape\s+(?:edge|shape)[\w\s\-]*|edge\s*mini|edgemini|nextdent\s*\w*|asiga\s+\w+|formlabs\s+form\s*\d)\b/i;

function detectEquip(name: string): { scanner?: string; impressora?: string } {
  const n = (name || "").toLowerCase();
  if (!n || ACCESSORY_RE.test(n)) return {};
  const s = n.match(SCANNER_RE);
  if (s) return { scanner: s[0].replace(/\s+/g, " ").trim() };
  const i = n.match(IMPRESSORA_RE);
  if (i) return { impressora: i[0].replace(/\s+/g, " ").trim() };
  return {};
}

function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .map((w) => (w.length <= 2 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

type RecommendedCourse = { id: string; title: string; start_date: string | null; modality: string | null };

export default function CoursesPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [phonePendingOpen, setPhonePendingOpen] = useState(false);
  const [contestsOpen, setContestsOpen] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const { data: phonePending = [] } = useKolPhonePending();
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [wonEquip, setWonEquip] = useState<Record<string, { scanner?: string; impressora?: string }>>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEmail, setEditingEmail] = useState<string | undefined>(undefined);
  const [courseStats, setCourseStats] = useState<Record<string, CourseStats>>({});
  const [coursesByProf, setCoursesByProf] = useState<Record<string, ProfCourseRow[]>>({});
  const [recommendedByProf, setRecommendedByProf] = useState<Record<string, RecommendedCourse[]>>({});
  const [coursesFor, setCoursesFor] = useState<Professional | null>(null);
  const [coursesStartNew, setCoursesStartNew] = useState(false);
  const [shareFor, setShareFor] = useState<Professional | null>(null);
  const [casesFor, setCasesFor] = useState<Professional | null>(null);
  const [summaries, setSummaries] = useState<Record<string, PurchaseSummary>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [courseLeads, setCourseLeads] = useState<Record<string, ProfessionalCourseLeads>>({});


  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("lia_attendances")
        .select("id, nome, prof_display_name, email, area_atuacao, especialidade, prof_photo_url, prof_cro, prof_course_platform, prof_updated_at, created_at, equip_scanner, equip_scanner_bancada, equip_impressora, equip_cad, prof_rating_quality, prof_rating_price, prof_rating_value, prof_wa_ddi, prof_wa_number, prof_kol_form_ids, prof_kol_coupons, prof_kol_commissions")
        .not("prof_updated_at", "is", null)
        .is("merged_into", null)
        .eq("is_test", false)
        .order("prof_updated_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      const list = ((data ?? []) as any[]).map((p) => ({ ...p, nome: p.prof_display_name || p.nome })) as Professional[];
      setProfessionals(list);

      // Carrega equipamentos a partir de deals ganhos
      const leadIds = list.map((p) => p.id);

      // Estatísticas de cursos por profissional
      if (leadIds.length > 0) {
        const { data: pcourses } = await supabase
          .from("professional_courses")
          .select("id, producer_lead_id, title, status, modality, start_date, end_date, start_time, end_time, enrolled_count, max_students, views_count, interested_count, source_smartops_course_id")
          .in("producer_lead_id", leadIds)
          .order("start_date", { ascending: true, nullsFirst: false });
        const stats: Record<string, CourseStats> = {};
        const grouped: Record<string, ProfCourseRow[]> = {};
        const today = new Date().toISOString().slice(0, 10);
        for (const c of (pcourses ?? []) as any[]) {
          const s = (stats[c.producer_lead_id] ??= { total: 0, ativos: 0, realizados: 0, views: 0, interested: 0 });
          s.total += 1;
          const encerrado = c.status === "encerrado" || (c.end_date && c.end_date < today);
          if (encerrado) s.realizados += 1;
          else if (c.status === "publicado") s.ativos += 1;
          s.views += c.views_count ?? 0;
          s.interested += c.interested_count ?? 0;
          (grouped[c.producer_lead_id] ??= []).push(c as ProfCourseRow);
        }
        setCourseStats(stats);
        setCoursesByProf(grouped);

        // Treinamentos liberados para "Cursos recomendados" — só entram no card
        // depois de aprovados para o profissional (recommend_professional_ids).
        const { data: recs } = await (supabase as any)
          .from("smartops_courses")
          .select("id, title, modality, instructor_name, recommend_professional_ids")
          .eq("recommend_on_instructor_card" as any, true)
          .eq("active", true)
          .order("title", { ascending: true });
        const recGrouped: Record<string, RecommendedCourse[]> = {};
        // Quando o profissional já tem a cópia editável (importada), a origem
        // Smart Dent não é listada de novo — evita o curso aparecer duas vezes.
        const imported = new Set(
          ((pcourses ?? []) as any[])
            .filter((pc) => pc.source_smartops_course_id)
            .map((pc) => `${pc.producer_lead_id}:${pc.source_smartops_course_id}`)
        );
        for (const c of (recs ?? []) as any[]) {
          const ids: string[] = Array.isArray(c.recommend_professional_ids) ? c.recommend_professional_ids : [];
          for (const pid of ids) {
            if (imported.has(`${pid}:${c.id}`)) continue;
            (recGrouped[pid] ??= []).push(c);
          }
        }
        setRecommendedByProf(recGrouped);
      } else {
        setCourseStats({});
        setCoursesByProf({});
      }

      if (leadIds.length > 0) {
        // Resumo financeiro real (CRM ganho / ERP Omie / e-commerce)
        fetchPurchaseSummaries(leadIds)
          .then(setSummaries)
          .catch(() => setSummaries({}));
        // Leads das inscrições públicas dos cursos (instrutor ou recomendado)
        fetchProfessionalCourseLeads(leadIds)
          .then(setCourseLeads)
          .catch(() => setCourseLeads({}));

        const { data: wonDeals } = await supabase
          .from("deals")
          .select("id, lead_id, piperun_deal_id")
          .in("lead_id", leadIds)
          .eq("status", "ganha");
        // deal_items.deal_id guarda o piperun_deal_id (texto), não o UUID de deals.id
        const dealIds = (wonDeals ?? [])
          .map((d: any) => (d.piperun_deal_id != null ? String(d.piperun_deal_id) : null))
          .filter((v: string | null): v is string => !!v);
        const dealToLead = new Map<string, string>(
          (wonDeals ?? [])
            .filter((d: any) => d.piperun_deal_id != null)
            .map((d: any) => [String(d.piperun_deal_id), d.lead_id])
        );

        const map: Record<string, { scanner?: string; impressora?: string }> = {};
        if (dealIds.length > 0) {
          const { data: items } = await supabase
            .from("deal_items")
            .select("deal_id, product_name, synced_at")
            .in("deal_id", dealIds)
            .order("synced_at", { ascending: false });
          for (const it of (items ?? []) as any[]) {
            const leadId = dealToLead.get(String(it.deal_id));
            if (!leadId) continue;
            const det = detectEquip(it.product_name || "");
            if (!map[leadId]) map[leadId] = {};
            if (det.scanner && !map[leadId].scanner) map[leadId].scanner = titleCase(det.scanner);
            if (det.impressora && !map[leadId].impressora) map[leadId].impressora = titleCase(det.impressora);
          }
        }
        setWonEquip(map);
      } else {
        setWonEquip({});
        setSummaries({});
      }

    } catch (e: any) {
      toast({ title: "Erro ao carregar profissionais", description: e.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const openNew = () => {
    setEditingEmail(undefined);
    setModalOpen(true);
  };

  const openEdit = (email: string | null) => {
    if (!email) return;
    setEditingEmail(email);
    setModalOpen(true);
  };

  const onSaved = () => {
    void load();
  };

  return (
    <Tabs defaultValue="profissionais" className="space-y-6">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <GraduationCap className="w-6 h-6 text-primary" />
          <div>
            <h2 className="text-2xl font-semibold">Profissionais</h2>
            <p className="text-sm text-muted-foreground">Profissionais parceiros e cursos</p>
          </div>
        </div>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="profissionais" className="flex-1 sm:flex-none">Profissionais e cursos</TabsTrigger>
          <TabsTrigger value="beyond-digital" className="flex-1 sm:flex-none">BEYOND DIGITAL</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="profissionais" className="mt-0 space-y-6">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={() => setDefaultsOpen(true)}>
            Configurações de comissionamento padrão
          </Button>
          <Button variant="outline" onClick={() => setContestsOpen(true)}>Contestações de KOL</Button>
          <Button variant="outline" onClick={() => setAgendaOpen(true)}>Agenda de eventos KOL</Button>
          <Button variant="outline" onClick={() => setPhonePendingOpen(true)}>
            Pendências de celular
            {phonePending.length > 0 && <Badge variant="destructive" className="ml-2">{phonePending.length}</Badge>}
          </Button>
          <Button onClick={openNew}>
            <Plus className="w-4 h-4 mr-2" /> Adicionar profissional
          </Button>
        </div>
      <KolPhonePendingDialog open={phonePendingOpen} onOpenChange={setPhonePendingOpen} />
      <KolCommissionDefaultsDialog open={defaultsOpen} onOpenChange={setDefaultsOpen} />
      <KolContestationsDialog open={contestsOpen} onOpenChange={setContestsOpen} />
      <KolEventAgendaDialog open={agendaOpen} onOpenChange={setAgendaOpen} />

      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin mr-2" /> Carregando…
        </div>
      ) : professionals.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Nenhum profissional cadastrado ainda. Clique em <strong>Adicionar profissional</strong> para começar.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {professionals.map((p) => {
            const stats = courseStats[p.id];
            const recs = recommendedByProf[p.id] ?? [];
            const totalCursos = (stats?.total ?? 0) + recs.length;
            const isOpen = !!expanded[p.id];
            return (
              <Card key={p.id} className="overflow-hidden">
                <Button
                  type="button"
                  onClick={() => setExpanded((e) => ({ ...e, [p.id]: !e[p.id] }))}
                  variant="ghost"
                  className="w-full h-auto flex flex-wrap items-center justify-start gap-3 px-4 py-3 text-left whitespace-normal hover:bg-muted/40 transition-colors"
                >
                  <div className="w-11 h-11 rounded-full bg-muted overflow-hidden border shrink-0">
                    {p.prof_photo_url ? (
                      <img src={p.prof_photo_url} alt={p.nome ?? ""} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <UserCircle className="w-6 h-6 text-muted-foreground" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{p.nome ?? "(sem nome)"}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[p.area_atuacao, p.especialidade, p.prof_cro ? `CRO: ${p.prof_cro}` : null].filter(Boolean).join(" · ") || p.email}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 min-w-0 basis-full sm:basis-auto sm:ml-auto">
                    <ProfessionalKolCardStats
                      compact
                      formIds={(p.prof_kol_form_ids ?? []) as { id: string; name: string }[]}
                      coupons={(p.prof_kol_coupons ?? []) as any}
                      commissions={(p.prof_kol_commissions ?? []) as any}
                    />
                    <ProfessionalCourseLeadStats compact data={courseLeads[p.id]} />
                    <Badge variant="secondary" className="text-xs">{totalCursos} {totalCursos === 1 ? "curso" : "cursos"}</Badge>
                    {(stats?.ativos ?? 0) > 0 && (
                      <Badge variant="outline" className="text-xs text-green-600 border-green-600/40">{stats?.ativos} ativos</Badge>
                    )}
                  </div>
                  <ChevronDown className={cn("w-5 h-5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
                </Button>

                {isOpen && (
                  <CardContent className="p-4 pt-0 space-y-3 border-t">
                    <div className="flex flex-wrap gap-1 pt-3">
                      {p.area_atuacao && <Badge variant="secondary" className="text-xs">{p.area_atuacao}</Badge>}
                      {p.especialidade && <Badge variant="outline" className="text-xs">{p.especialidade}</Badge>}
                      {p.prof_course_platform && <Badge variant="outline" className="text-xs">{p.prof_course_platform}</Badge>}
                      {p.email && <Badge variant="outline" className="text-xs font-normal">{p.email}</Badge>}
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t">
                      <div className="text-center">
                        <div className="text-lg font-semibold">{totalCursos}</div>
                        <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Cursos</div>
                      </div>
                      <div className="text-center">
                        <div className="text-lg font-semibold text-green-600">{stats?.ativos ?? 0}</div>
                        <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Ativos</div>
                      </div>
                      <div className="text-center">
                        <div className="text-lg font-semibold text-blue-600">{stats?.realizados ?? 0}</div>
                        <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Realizados</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="flex items-center gap-1.5 text-muted-foreground">
                        <Eye className="w-3.5 h-3.5" />
                        <span><strong className="text-foreground">{stats?.views ?? 0}</strong> visualizações</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-muted-foreground">
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span><strong className="text-foreground">{stats?.interested ?? 0}</strong> interessados</span>
                      </div>
                    </div>

                    <div className="border-t pt-2 space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">Cursos</div>
                      {recs.map((c) => (
                        <div key={`rec-${c.id}`} className="rounded-md border px-2 py-1.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium truncate flex-1" title={c.title}>{c.title}</span>
                            <Badge variant="secondary" className="text-[10px] shrink-0">Smart Dent</Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {c.start_date ? new Date(c.start_date + "T12:00:00").toLocaleDateString("pt-BR") : "Data a definir"}
                            {c.modality ? ` · ${c.modality}` : ""}
                          </div>
                        </div>
                      ))}
                      {(coursesByProf[p.id] ?? []).length === 0 && recs.length === 0 ? (
                        <div className="text-xs text-muted-foreground">Nenhum curso cadastrado.</div>
                      ) : (
                        (coursesByProf[p.id] ?? []).slice(0, 4).map((c) => {
                          const st = getCourseStatusBadge(c);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setCoursesStartNew(false);
                                setCoursesFor(p);
                              }}
                              className="w-full text-left rounded-md border bg-muted/30 px-2 py-1.5 hover:bg-muted transition-colors"
                            >
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-medium truncate flex-1">{c.title}</span>
                                <span className={cn("shrink-0 text-[10px] px-1.5 py-0.5 rounded-full border font-medium", st.cls)}>
                                  {st.label}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 mt-1 text-[11px] text-muted-foreground">
                                <span className="flex items-center gap-1">
                                  <UserCircle className="w-3 h-3" />
                                  {c.enrolled_count ?? 0}{c.max_students ? `/${c.max_students}` : ""} inscritos
                                </span>
                                <span className="flex items-center gap-1">
                                  <Eye className="w-3 h-3" />
                                  {c.views_count ?? 0} views
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                      {(coursesByProf[p.id] ?? []).length > 4 && (
                        <button
                          type="button"
                          className="text-[11px] text-primary hover:underline"
                          onClick={() => {
                            setCoursesStartNew(false);
                            setCoursesFor(p);
                          }}
                        >
                          Ver todos os {(coursesByProf[p.id] ?? []).length} cursos
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Avaliações</span>
                      <StarRating value={avgRating(p)} />
                    </div>

                    <div className="space-y-1 text-xs border-t pt-2">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Cliente desde:</span>
                        <span className="font-medium">{formatClienteDesde(p.created_at)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">Scanner:</span>
                        {(() => {
                          const v = sanitizeEquipmentLabel(p.equip_scanner) || wonEquip[p.id]?.scanner || sanitizeEquipmentLabel(p.equip_scanner_bancada);
                          return <span className="font-medium truncate text-right" title={v ?? ""}>{v || "—"}</span>;
                        })()}
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">Impressora 3D:</span>
                        {(() => {
                          const v = sanitizeEquipmentLabel(p.equip_impressora) || wonEquip[p.id]?.impressora;
                          return <span className="font-medium truncate text-right" title={v ?? ""}>{v || "—"}</span>;
                        })()}
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">CAD / Software:</span>
                        <span className="font-medium truncate text-right" title={p.equip_cad ?? ""}>
                          {sanitizeEquipmentLabel(p.equip_cad) || "—"}
                        </span>
                      </div>
                    </div>

                    {(() => {
                      const s = summaries[p.id] ?? EMPTY_SUMMARY;
                      const hasPurchase = s.purchaseCount > 0;
                      return (
                        <div className="space-y-1 text-xs border-t pt-2">
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                            Informações comerciais
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground shrink-0">Última compra:</span>
                            <span className="font-medium text-right truncate">
                              {hasPurchase ? fmtDate(s.lastPurchaseDate) : "Sem compras"}
                            </span>
                          </div>
                          {hasPurchase && s.lastPurchaseName && (
                            <div className="text-[11px] text-muted-foreground truncate" title={s.lastPurchaseName}>
                              {s.lastPurchaseName}
                            </div>
                          )}
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground shrink-0">Vendedor:</span>
                            <span className="font-medium text-right truncate">
                              {(hasPurchase ? s.lastPurchaseVendor : s.openVendor) || "—"}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground shrink-0">Total investido:</span>
                            <span className="font-semibold text-right text-green-600">{fmtBRL(s.totalInvested)}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-muted-foreground shrink-0">Nº de compras:</span>
                            <span className="font-medium text-right">
                              {s.purchaseCount} {s.purchaseCount === 1 ? "compra" : "compras"}
                            </span>
                          </div>
                          {s.openCount > 0 && (
                            <>
                              <div className="flex justify-between gap-2">
                                <span className="text-muted-foreground shrink-0">Em negociação:</span>
                                <span className="font-medium text-right">
                                  {s.openCount} {s.openCount === 1 ? "negócio" : "negócios"}
                                  {s.openValue > 0 ? ` · ${fmtBRL(s.openValue)}` : ""}
                                </span>
                              </div>
                              {s.openProduct && (
                                <div className="text-[11px] text-muted-foreground truncate" title={s.openProduct}>
                                  {s.openProduct}
                                  {s.openDate ? ` — ${fmtDate(s.openDate)}` : ""}
                                  {s.openPipeline ? ` · ${s.openPipeline}` : ""}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })()}

                    <ProfessionalKolCardStats
                      formIds={(p.prof_kol_form_ids ?? []) as { id: string; name: string }[]}
                      coupons={(p.prof_kol_coupons ?? []) as any}
                      commissions={(p.prof_kol_commissions ?? []) as any}
                    />
                    <ProfessionalCourseLeadStats data={courseLeads[p.id]} />

                    <div className="grid grid-cols-2 gap-2 pt-2">
                      <Button size="sm" variant="outline" onClick={() => openEdit(p.email)}>
                        <Pencil className="w-3.5 h-3.5 mr-1.5" /> Editar perfil
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setCoursesStartNew(true);
                          setCoursesFor(p);
                        }}
                      >
                        <Plus className="w-3.5 h-3.5 mr-1.5" /> Adicionar curso
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setCoursesStartNew(false);
                          setCoursesFor(p);
                        }}
                      >
                        <BookOpen className="w-3.5 h-3.5 mr-1.5" /> Ver cursos
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setShareFor(p)}>
                        <Link2 className="w-3.5 h-3.5 mr-1.5" /> Compartilhar link
                      </Button>
                      <Button size="sm" variant="outline" className="col-span-2" onClick={() => setCasesFor(p)}>
                        <Stethoscope className="w-3.5 h-3.5 mr-1.5" /> Casos clínicos
                      </Button>
                    </div>
                  </CardContent>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingEmail ? "Editar profissional" : "Adicionar profissional"}</DialogTitle>
          </DialogHeader>
          <CoursesProfessionalProfile
            key={editingEmail ?? "new"}
            initialEmail={editingEmail}
            startEditing={Boolean(editingEmail)}
            onSaved={onSaved}
          />
        </DialogContent>
      </Dialog>

      {coursesFor && (
        <ProfessionalCoursesModal
          key={`${coursesFor.id}-${coursesStartNew}`}
          open={!!coursesFor}
          onOpenChange={(o) => !o && setCoursesFor(null)}
          professional={{ id: coursesFor.id, nome: coursesFor.nome, email: coursesFor.email }}
          startNew={coursesStartNew}
          onChanged={() => void load()}
        />
      )}

      {casesFor && (
        <ClinicalCasesDialog
          open
          onOpenChange={(o) => !o && setCasesFor(null)}
          leadId={casesFor.id}
          name={casesFor.nome || "Profissional"}
          origin={(casesFor.prof_kol_form_ids ?? []).length ? "ficha_kol" : "ficha_profissional"}
        />
      )}

      {shareFor && (
        <ShareCoursePortalDialog
          open={!!shareFor}
          onOpenChange={(o) => !o && setShareFor(null)}
          professional={shareFor}
        />
      )}
      </TabsContent>

      <TabsContent value="beyond-digital" className="mt-0">
        <BeyondDigitalWorkspace />
      </TabsContent>
    </Tabs>
  );
}