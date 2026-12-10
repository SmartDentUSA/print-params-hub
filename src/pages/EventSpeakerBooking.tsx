import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AREA_ATUACAO_OPTIONS, ESPECIALIDADE_OPTIONS } from "@/lib/dentalTaxonomy";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DEFAULT_GAP_MINUTES, minutesLabel, normalizeSpeakerRules, talkStartTimes } from "@/lib/eventSpeakerRules";
import { eventSpeakerSummary } from "@/lib/eventSpeakerSummary";
import {
  CalendarDays,
  Check,
  ChevronsUpDown,
  Clock,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  Mic,
} from "lucide-react";

type Session = { date?: string; start_time?: string; end_time?: string; theme?: string };
type Speaker = {
  name?: string;
  instagram?: string;
  theme?: string;
  photo_url?: string;
  professional_id?: string; // só para a equipe interna
  speaker_slug?: string; // código público do palestrante
  sessions?: Session[];
  support_sessions?: Session[];
};
type Professional = {
  id: string;
  name: string;
  instagram: string;
  photo_url: string;
  specialty: string;
  cro: string;
  mini_bio: string;
};
type EventInfo = {
  id: string;
  name: string;
  location: string | null;
  company_stand: string | null;
  start_date: string | null;
  end_date: string | null;
  event_logo_url: string | null;
  instagram_handle: string | null;
  start_time?: string | null;
  end_time?: string | null;
};

const FN = "event-speaker-booking";
const SLOT_START_HOUR = 8;
const SLOT_END_HOUR = 20;

const handleOf = (v?: string | null) =>
  String(v || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/\/+$/, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, "")
    .toLowerCase();

const dayLabel = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, dd));
  const wd = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][dt.getUTCDay()];
  return { wd: wd.toUpperCase(), day: String(dd).padStart(2, "0"), month: String(m).padStart(2, "0") };
};

const hourOf = (v?: string | null, fallback = 0) => {
  const h = Number(String(v || "").slice(0, 2));
  return Number.isFinite(h) && String(v || "").includes(":") ? h : fallback;
};

/** Grade horária do evento (1 em 1 hora), a partir do horário de início/fim cadastrado. */
const buildSlots = (start?: string | null, end?: string | null) => {
  const s = hourOf(start, SLOT_START_HOUR);
  const e = Math.max(s + 1, hourOf(end, SLOT_END_HOUR));
  return Array.from({ length: e - s }, (_, i) => `${String(s + i).padStart(2, "0")}:00`);
};

const DURATION_OPTIONS = [30, 60, 90, 120, 150, 180];

const toMin = (t?: string | null) => {
  const [h, m] = String(t || "").slice(0, 5).split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};

const fromMin = (v: number) =>
  `${String(Math.floor(v / 60) % 24).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;

const durationLabel = (mins: number) =>
  mins < 60
    ? `${mins} min`
    : mins % 60 === 0
      ? `${mins / 60}h`
      : `${Math.floor(mins / 60)}h${mins % 60}`;

const durationOf = (s?: Session | null) => {
  if (!s) return 60;
  const st = toMin(s.start_time);
  const en = toMin(s.end_time);
  if (st === null || en === null || en <= st) return 60;
  return en - st;
};


const DDI_OPTIONS = [
  { value: "55", label: "🇧🇷 +55 (Brasil)" },
  { value: "1", label: "🇺🇸 +1 (EUA/Canadá)" },
  { value: "351", label: "🇵🇹 +351 (Portugal)" },
  { value: "34", label: "🇪🇸 +34 (Espanha)" },
  { value: "54", label: "🇦🇷 +54 (Argentina)" },
  { value: "56", label: "🇨🇱 +56 (Chile)" },
  { value: "57", label: "🇨🇴 +57 (Colômbia)" },
  { value: "52", label: "🇲🇽 +52 (México)" },
];

// Mesmos campos e taxonomias do cadastro de Profissionais em Cursos
const emptyNew = {
  name: "",
  email: "",
  area_atuacao: "",
  specialty: "",
  birth_date: "",
  cro: "",
  course_platform: "",
  instagram: "",
  wa_ddi: "55",
  wa_number: "",
  mini_bio: "",
};

export default function EventSpeakerBooking() {
  const { eventId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const kolToken = useMemo(() => {
    const t = searchParams.get("token") || "";
    try {
      if (t) sessionStorage.setItem("kol-portal-token", t);
      return t || sessionStorage.getItem("kol-portal-token") || "";
    } catch { return t; }
  }, [searchParams]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [days, setDays] = useState<string[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [activeDay, setActiveDay] = useState<string>("");
  // Regras do evento: intervalo entre apresentações e tempo fixo (quando definido).
  const [rules, setRules] = useState({ gap_minutes: DEFAULT_GAP_MINUTES, duration_minutes: null as number | null });
  const GAP_MIN = rules.gap_minutes;
  const fixedDuration = rules.duration_minutes;
  /** Tempo que um novo horário ocupa ao conferir o intervalo. */
  const newDur = fixedDuration ?? 60;
  const gapText = GAP_MIN > 0 ? `${minutesLabel(GAP_MIN)} de intervalo` : "";

  const [personId, setPersonId] = useState<string>("");
  const [kolPhone, setKolPhone] = useState<string>(() => {
    try { return localStorage.getItem("kol-agenda:phone") || ""; } catch { return ""; }
  });
  const [isStaffSession, setIsStaffSession] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Modal de tema + duração por horário
  const [slotDialog, setSlotDialog] = useState<{
    date: string;
    time: string;
    theme: string;
    duration: number;
    existing: boolean;
  } | null>(null);


  // Modal de novo palestrante
  const [newOpen, setNewOpen] = useState(false);
  const [newForm, setNewForm] = useState({ ...emptyNew });
  const [newPhoto, setNewPhoto] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);

  const restored = useRef(false);

  const call = useCallback(
    async (payload: Record<string, unknown>) => {
      const { data, error } = await supabase.functions.invoke(FN, {
        body: { event_id: eventId, ...(kolToken ? { kol_token: kolToken } : {}), ...payload },
      });
      if (error) {
        const ctx: any = (error as any).context;
        let msg = error.message;
        try {
          const j = await ctx?.json?.();
          if (j?.error) msg = j.error;
        } catch { /* ignore */ }
        throw new Error(msg);
      }
      if ((data as any)?.error) throw new Error((data as any).error);
      return data as any;
    },
    [eventId, kolToken],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await call({ action: "bootstrap" });
      setEvent(res.event);
      setDays(res.days || []);
      setRules(normalizeSpeakerRules(res.rules));
      setSpeakers(res.speakers || []);
      setProfessionals(res.professionals || []);
      if (res.session?.kind === "kol" && res.session.lead_id) setPersonId(res.session.lead_id);
      setIsStaffSession(res.session?.kind === "staff");
      setActiveDay((cur) => cur || (res.days?.[0] ?? ""));
    } catch (e: any) {
      setError(e?.message || "Não foi possível carregar a agenda.");
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => { load(); }, [load]);

  // Recupera palestrante escolhido neste aparelho
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const saved = localStorage.getItem(`kol-agenda:${eventId}`);
      if (saved) setPersonId(JSON.parse(saved)?.professional_id || "");
    } catch { /* ignore */ }
  }, [eventId]);

  const SLOTS = useMemo(() => buildSlots(event?.start_time, event?.end_time), [event?.start_time, event?.end_time]);
  const summary = useMemo(() => {
    const start = hourOf(event?.start_time, SLOT_START_HOUR);
    const end = Math.max(start + 1, hourOf(event?.end_time, SLOT_END_HOUR));
    return eventSpeakerSummary(days, start * 60, end * 60, rules, speakers);
  }, [days, event?.start_time, event?.end_time, rules, speakers]);

  const person = useMemo(() => professionals.find((p) => p.id === personId) ?? null, [professionals, personId]);

  const mine = useMemo(() => {
    if (!person) return null;
    return (
      speakers.find((s) => (s.professional_id || s.speaker_slug) === person.id) ??
      speakers.find((s) => handleOf(s.instagram) && handleOf(s.instagram) === handleOf(person.instagram)) ??
      speakers.find((s) => (s.name || "").trim().toLowerCase() === person.name.trim().toLowerCase()) ??
      null
    );
  }, [speakers, person]);

  const mySessions = useMemo<Session[]>(
    () => (mine?.sessions || []).filter((s) => s.date && s.start_time),
    [mine],
  );

  const mySupport = useMemo<Session[]>(
    () => (mine?.support_sessions || []).filter((s) => s.date && s.start_time),
    [mine],
  );

  const mySupportAt = (date: string, time: string) =>
    mySupport.find((s) => s.date === date && String(s.start_time).slice(0, 5) === time) ?? null;

  /** Outros profissionais que também marcaram apoio comercial neste horário (informativo). */
  const supportOthers = (date: string, time: string) =>
    speakers
      .filter((s) => (!mine || s !== mine) &&
        (s.support_sessions || []).some((x) => x.date === date && String(x.start_time).slice(0, 5) === time))
      .map((s) => s.name || "")
      .filter(Boolean);

  const mySlotAt = (date: string, time: string) =>
    mySessions.find((s) => s.date === date && String(s.start_time).slice(0, 5) === time) ?? null;

  /** Grade das apresentações: segue tempo + intervalo do evento; horários já agendados continuam visíveis. */
  const TALK_SLOTS = useMemo(() => {
    const s = hourOf(event?.start_time, SLOT_START_HOUR);
    const e = Math.max(s + 1, hourOf(event?.end_time, SLOT_END_HOUR));
    const base = talkStartTimes(s * 60, e * 60, rules);
    const extra = speakers
      .flatMap((sp) => sp.sessions || [])
      .filter((x) => x.date === activeDay && x.start_time)
      .map((x) => String(x.start_time).slice(0, 5));
    return Array.from(new Set([...base, ...extra])).sort();
  }, [event?.start_time, event?.end_time, rules, speakers, activeDay]);

  /** Sessão própria que cobre este horário (duração maior que 1 hora). */
  const myCoverAt = (date: string, time: string) => {
    const cell = toMin(time)!;
    return (
      mySessions.find((s) => {
        if (s.date !== date) return false;
        const st = toMin(s.start_time)!;
        return cell > st && cell < (toMin(s.end_time) ?? st + 60);
      }) ?? null
    );
  };

  /** Horários bloqueados por outros palestrantes: ocupados ou dentro do intervalo. */
  const blocked = useMemo(() => {
    const map = new Map<string, { name: string; reason: "busy" | "gap" }>();
    for (const s of speakers) {
      if (mine && s === mine) continue;
      for (const ses of s.sessions || []) {
        const start = toMin(ses.start_time);
        if (!ses.date || start === null) continue;
        const end = toMin(ses.end_time) ?? start + 60;
        for (const t of TALK_SLOTS) {
          const cell = toMin(t)!;
          const key = `${ses.date}|${t}`;
          if (cell < end && cell + newDur > start) map.set(key, { name: s.name || "", reason: "busy" });
          else if (cell < end + GAP_MIN && cell + newDur + GAP_MIN > start && !map.has(key))
            map.set(key, { name: s.name || "", reason: "gap" });
        }
      }
    }
    return map;
  }, [speakers, mine, TALK_SLOTS, GAP_MIN, newDur]);

  /** Intervalo em volta das próprias demonstrações. */
  const myGap = (date: string, time: string) => {
    const cell = toMin(time)!;
    return mySessions.some((s) => {
      if (s.date !== date) return false;
      const st = toMin(s.start_time)!;
      const en = toMin(s.end_time) ?? st + 60;
      const inside = cell >= st && cell < en;
      return !inside && cell < en + GAP_MIN && cell + newDur + GAP_MIN > st;
    });
  };

  /** Minutos livres a partir deste horário, respeitando o intervalo do evento. */
  const freeMinutesAt = (date: string, time: string) => {
    const st = toMin(time)!;
    const dayEnd = (toMin(SLOTS[SLOTS.length - 1]) ?? st) + 60;
    let limit = dayEnd - st;
    for (const s of speakers) {
      for (const ses of s.sessions || []) {
        if (ses.date !== date) continue;
        const isMineSame = mine && s === mine && String(ses.start_time).slice(0, 5) === time;
        if (isMineSame) continue;
        const oStart = toMin(ses.start_time);
        if (oStart === null) continue;
        if (oStart > st) limit = Math.min(limit, oStart - GAP_MIN - st);
      }
    }
    return limit;
  };

  /** Duração máxima oferecida quando o palestrante escolhe o tempo. */
  const maxDurationAt = (date: string, time: string) =>
    Math.min(180, Math.floor(Math.max(30, freeMinutesAt(date, time)) / 30) * 30);


  const persist = useCallback(
    async (slots: Session[], support: Session[] = mySupport) => {
      if (!person) return;
      if (!isStaffSession && !kolToken && kolPhone.replace(/\D/g, "").length < 10) {
        toast.error("Informe seu celular com DDD para confirmar a agenda.");
        return false;
      }
      setSaving(true);
      try {
        const res = await call({
          action: slots.length || support.length ? "book" : "release",
          professional_id: person.id,
          kol_phone: kolPhone,
          name: person.name,
          instagram: person.instagram,
          photo_url: person.photo_url,
          slots: slots.map((s) => ({
            date: s.date,
            start_time: String(s.start_time).slice(0, 5),
            duration_minutes: durationOf(s),
            theme: s.theme,
          })),
          support_slots: support.map((s) => ({ date: s.date, start_time: String(s.start_time).slice(0, 5) })),
        });
        setSpeakers(res.speakers || []);
        try {
          if (kolPhone) localStorage.setItem("kol-agenda:phone", kolPhone);
          localStorage.setItem(`kol-agenda:${eventId}`, JSON.stringify({ professional_id: person.id }));
        } catch { /* ignore */ }
        return true;
      } catch (e: any) {
        toast.error(e?.message || "Falha ao salvar horário");
        load();
        return false;
      } finally {
        setSaving(false);
      }
    },
    [call, person, eventId, load, mySupport, kolPhone, kolToken, isStaffSession],
  );

  function openSlot(date: string, time: string) {
    if (!person) return toast.error("Selecione o palestrante primeiro.");
    const b = blocked.get(`${date}|${time}`);
    if (b) {
      return toast.error(
        b.reason === "busy"
          ? `Horário reservado por ${b.name}.`
          : `É preciso ${gapText} em relação à demonstração de ${b.name}.`,
      );
    }
    const cover = myCoverAt(date, time);
    const existing = mySlotAt(date, time) || cover;
    if (!existing && myGap(date, time)) {
      return toast.error(`É preciso deixar ${gapText} entre suas demonstrações.`);
    }
    const start = existing ? String(existing.start_time).slice(0, 5) : time;
    setSlotDialog({
      date,
      time: start,
      theme: existing?.theme || mySessions[0]?.theme || "",
      duration: fixedDuration ?? (existing ? durationOf(existing) : 60),
      existing: !!existing,
    });
  }

  async function confirmSlot() {
    if (!slotDialog) return;
    const theme = slotDialog.theme.trim();
    if (theme.length < 3) return toast.error("Informe o tema da demonstração.");
    if (fixedDuration) {
      if (fixedDuration > freeMinutesAt(slotDialog.date, slotDialog.time)) {
        return toast.error(
          `Neste horário não cabe a apresentação de ${minutesLabel(fixedDuration)}${gapText ? ` com ${gapText}` : ""}.`,
        );
      }
    } else {
      const max = maxDurationAt(slotDialog.date, slotDialog.time);
      if (slotDialog.duration > max) {
        return toast.error(
          `Neste horário a duração máxima é ${durationLabel(max)}${gapText ? ` (${gapText} obrigatório)` : ""}.`,
        );
      }
    }
    const rest = mySessions.filter(
      (s) => !(s.date === slotDialog.date && String(s.start_time).slice(0, 5) === slotDialog.time),
    );
    const start = toMin(slotDialog.time)!;
    const next = [
      ...rest,
      {
        date: slotDialog.date,
        start_time: slotDialog.time,
        end_time: fromMin(start + slotDialog.duration),
        theme,
      },
    ].sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));
    const ok = await persist(next);
    if (ok) {
      setSlotDialog(null);
      toast.success("Horário confirmado! Já aparece na TV do estande.");
    }
  }


  async function removeSlot() {
    if (!slotDialog) return;
    const next = mySessions.filter(
      (s) => !(s.date === slotDialog.date && String(s.start_time).slice(0, 5) === slotDialog.time),
    );
    const ok = await persist(next);
    if (ok) {
      setSlotDialog(null);
      toast.success("Horário liberado.");
    }
  }

  async function toggleSupport(date: string, time: string) {
    if (!person) return toast.error("Selecione o palestrante primeiro.");
    // Apoio comercial não é bloqueante: vários KOLs podem estar no estande no mesmo horário.
    const exists = mySupportAt(date, time);
    const next = exists
      ? mySupport.filter((s) => !(s.date === date && String(s.start_time).slice(0, 5) === time))
      : [...mySupport, { date, start_time: time }].sort((a, b) =>
          `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`),
        );
    const ok = await persist(mySessions, next);
    if (ok) toast.success(exists ? "Apoio removido." : "Apoio comercial confirmado!");
  }

  const fileToBase64 = (f: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = reject;
      r.readAsDataURL(f);
    });

  async function createProfessional() {
    if (newForm.name.trim().length < 3) return toast.error("Informe o nome completo.");
    setCreating(true);
    try {
      let photo_base64: string | undefined;
      let photo_ext: string | undefined;
      if (newPhoto) {
        photo_base64 = await fileToBase64(newPhoto);
        photo_ext = (newPhoto.name.split(".").pop() || "jpg").toLowerCase();
      }
      const res = await call({ action: "create_professional", ...newForm, photo_base64, photo_ext });
      setProfessionals(res.professionals || []);
      setPersonId(res.professional?.id || "");
      setNewOpen(false);
      setNewForm({ ...emptyNew });
      setNewPhoto(null);
      toast.success("Palestrante cadastrado e disponível na lista de Profissionais.");
    } catch (e: any) {
      toast.error(e?.message || "Falha ao cadastrar palestrante");
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center bg-background">
        <p className="text-sm text-muted-foreground">{error || "Evento não encontrado."}</p>
        <Button variant="outline" onClick={load}><RefreshCw className="mr-2 h-4 w-4" /> Tentar novamente</Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted/30 pb-10">
      <header className="bg-primary text-primary-foreground px-4 py-5">
        <div className="mx-auto max-w-2xl space-y-2">
          {event.event_logo_url && (
            <img src={event.event_logo_url} alt={event.name} className="h-10 w-auto object-contain" />
          )}
          <h1 className="text-lg font-bold leading-tight">{event.name}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-90">
            {event.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {event.location}</span>}
            {event.company_stand && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> Estande {event.company_stand}</span>}
          </div>
          <p className="text-xs opacity-90 pt-1">
            Selecione o palestrante, toque no dia e no horário e informe o tema. A TV do estande atualiza automaticamente.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 p-4">
        {/* Seleção do palestrante */}
        <Card>
          <CardContent className="space-y-3 p-4">
            <Label className="text-xs">Palestrante *</Label>
            <div className="flex gap-2">
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" role="combobox" className="flex-1 justify-between font-normal">
                    <span className={cn("truncate", !person && "text-muted-foreground")}>
                      {person ? person.name : "Selecione o palestrante…"}
                    </span>
                    <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[260px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Buscar profissional…" />
                    <CommandList className="max-h-72">
                      <CommandEmpty>Nenhum profissional encontrado.</CommandEmpty>
                      <CommandGroup heading="Profissionais liberados">
                        {professionals.map((p) => (
                          <CommandItem
                            key={p.id}
                            value={`${p.name} ${p.specialty} ${p.instagram}`}
                            onSelect={() => {
                              setPersonId(p.id);
                              setPickerOpen(false);
                            }}
                          >
                            <Check className={cn("mr-2 h-4 w-4", personId === p.id ? "opacity-100" : "opacity-0")} />
                            <span className="truncate">{p.name}</span>
                            {p.specialty && (
                              <span className="ml-2 truncate text-xs text-muted-foreground">{p.specialty}</span>
                            )}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {isStaffSession && (
                <Button variant="secondary" onClick={() => setNewOpen(true)}>
                  <Plus className="mr-1.5 h-4 w-4" /> Novo
                </Button>
              )}
            </div>

            {person && !isStaffSession && !kolToken && (
              <div className="space-y-1">
                <Input
                  value={kolPhone}
                  onChange={(e) => setKolPhone(e.target.value)}
                  placeholder="Seu celular com DDD (confirma que é você)"
                  inputMode="tel"
                />
                <p className="text-xs text-muted-foreground">Use o mesmo celular do seu cadastro de profissional.</p>
              </div>
            )}

            {person && (
              <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
                {person.photo_url ? (
                  <img src={person.photo_url} alt={person.name} className="h-12 w-12 rounded-full border object-cover" />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border bg-muted text-sm font-bold">
                    {person.name.slice(0, 1)}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{person.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[person.specialty, person.instagram].filter(Boolean).join(" • ") || "Perfil cadastrado"}
                  </div>
                </div>
                <Badge variant="secondary" className="ml-auto shrink-0">
                  {mySessions.length} horário{mySessions.length === 1 ? "" : "s"}
                </Badge>
              </div>
            )}
          </CardContent>
        </Card>

        <section aria-label="Resumo das palestras" className="space-y-3 border-y py-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
            {[
              { label: "Total de palestras disponíveis", value: summary.totalTalks, icon: Mic },
              { label: "Horas totais de palestras", value: minutesLabel(summary.totalMinutes), icon: Clock },
              { label: "Profissionais com palestras", value: summary.professionals, icon: Users },
              { label: "Horários disponíveis", value: summary.availableCount, icon: CalendarDays },
            ].map(({ label, value, icon: Icon }) => (
              <div key={label} className="min-w-0">
                <dt className="flex items-start gap-1.5 text-xs text-muted-foreground"><Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />{label}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">Capacidade de todos os dias, sem os intervalos · {summary.totalTalks - summary.availableCount} horários ocupados ou bloqueados</p>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-primary">Ver horários disponíveis por dia</summary>
            <div className="mt-3 space-y-2">
              {summary.available.map(({ date, times }) => (
                <div key={date} className="flex flex-wrap gap-x-3 gap-y-1">
                  <span className="font-semibold">{date.split("-").reverse().join("/")}</span>
                  <span className="text-muted-foreground">{times.length ? times.join(" · ") : "Nenhum horário disponível"}</span>
                </div>
              ))}
            </div>
          </details>
        </section>

        {/* Calendário de demonstrações */}
        <div>
          <h2 className="text-base font-bold">Calendário de demonstrações</h2>
          <p className="text-xs text-muted-foreground">
            Escolha os horários em que você vai palestrar no estande. A TV atualiza automaticamente.
          </p>
        </div>

        {/* Dias */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((d) => {
            const l = dayLabel(d);
            const count = mySessions.filter((s) => s.date === d).length;
            return (
              <button
                key={d}
                onClick={() => setActiveDay(d)}
                className={cn(
                  "relative min-w-[76px] rounded-xl border px-3 py-2 text-center transition-colors",
                  activeDay === d ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                )}
              >
                <div className="text-[10px] font-semibold opacity-80">{l.wd}</div>
                <div className="text-lg font-bold leading-none">{l.day}</div>
                <div className="text-[10px] opacity-80">/{l.month}</div>
                {count > 0 && (
                  <span className="absolute -right-1 -top-1 rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold text-white">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Grade de horários */}
        <Card>
          <CardContent className="p-4">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
              <Clock className="h-4 w-4" /> {fixedDuration ? `Horários a cada ${minutesLabel(fixedDuration + GAP_MIN)}` : "Horários de 1 em 1 hora"}
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            </div>
            <p className="mb-3 text-[11px] text-muted-foreground">
              {fixedDuration
                ? `Cada apresentação dura ${minutesLabel(fixedDuration)}`
                : "A duração é escolhida no momento de agendar (de 30 em 30 minutos)"}
              {gapText ? ` e há ${gapText} obrigatório entre demonstrações.` : "."}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {(activeDay ? TALK_SLOTS : []).map((t) => {
                const key = `${activeDay}|${t}`;
                const other = blocked.get(key);
                const own = mySlotAt(activeDay, t);
                const cover = !own ? myCoverAt(activeDay, t) : null;
                const gap = !own && !cover && !other && myGap(activeDay, t);
                const dim = !!other || gap;
                return (
                  <button
                    key={key}
                    disabled={dim || saving}
                    onClick={() => openSlot(activeDay, t)}
                    className={cn(
                      "rounded-lg border px-2 py-2 text-sm font-medium transition-colors",
                      dim && "cursor-not-allowed border-dashed bg-muted text-muted-foreground",
                      !dim && own && "border-emerald-600 bg-emerald-600 text-white",
                      !dim && cover && "border-emerald-600 bg-emerald-600/70 text-white",
                      !dim && !own && !cover && "bg-card hover:bg-accent",
                    )}
                    title={
                      other
                        ? other.reason === "busy"
                          ? `Reservado por ${other.name}`
                          : `Intervalo após ${other.name}`
                        : gap
                          ? `Intervalo obrigatório de ${minutesLabel(GAP_MIN)}`
                          : (own || cover)?.theme || undefined
                    }
                  >
                    <div className="tabular-nums">{t}</div>
                    {other?.reason === "busy" && <div className="truncate text-[10px] opacity-80">{other.name}</div>}
                    {other?.reason === "gap" && <div className="truncate text-[10px] opacity-80">intervalo</div>}
                    {gap && <div className="truncate text-[10px] opacity-80">intervalo</div>}
                    {!dim && own && (
                      <div className="truncate text-[10px] opacity-90">
                        {durationLabel(durationOf(own))}{own.theme ? ` • ${own.theme}` : ""}
                      </div>
                    )}
                    {!dim && cover && <div className="truncate text-[10px] opacity-90">em andamento</div>}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border bg-card" /> Livre</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-emerald-600" /> Seu horário</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border border-dashed bg-muted" /> Ocupado / intervalo</span>
            </div>

          </CardContent>
        </Card>

        {/* Calendário de apoio comercial */}
        <div className="pt-2">
          <h2 className="text-base font-bold">Disponibilidade para apoio comercial durante o evento</h2>
          <p className="text-xs text-muted-foreground">
            Selecione os horários em que você estará disponível no estande da Smart Dent para apoio do time comercial.
            Este calendário não bloqueia ninguém — vários profissionais podem estar juntos no mesmo horário.
          </p>
        </div>

        <Card>
          <CardContent className="p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Clock className="h-4 w-4" /> Apoio comercial — {activeDay ? `${dayLabel(activeDay).day}/${dayLabel(activeDay).month}` : ""}
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {(activeDay ? SLOTS : []).map((t) => {
                const sup = mySupportAt(activeDay, t);
                const others = supportOthers(activeDay, t);
                return (
                  <button
                    key={`sup-${activeDay}|${t}`}
                    disabled={saving}
                    onClick={() => toggleSupport(activeDay, t)}
                    className={cn(
                      "rounded-lg border px-2 py-2 text-sm font-medium transition-colors",
                      sup ? "border-sky-600 bg-sky-600 text-white" : "bg-card hover:bg-accent",
                    )}
                    title={others.length ? `Também no estande: ${others.join(", ")}` : undefined}
                  >
                    <div className="tabular-nums">{t}</div>
                    {others.length > 0 && (
                      <div className={cn("truncate text-[10px]", sup ? "opacity-90" : "text-muted-foreground")}>
                        +{others.length} no estande
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border bg-card" /> Disponível p/ marcar</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-sky-600" /> Apoio confirmado</span>
              <span>+N = outros profissionais que também estarão no estande</span>
            </div>
          </CardContent>
        </Card>

        {/* Agenda do dia */}
        {speakers.length > 0 && (
          <Card>
            <CardContent className="space-y-2 p-4">
              <div className="text-sm font-semibold">Agenda do dia {activeDay ? dayLabel(activeDay).day : ""}</div>
              {speakers
                .flatMap((s) => (s.sessions || []).map((ses) => ({ s, ses })))
                .filter(({ ses }) => ses.date === activeDay)
                .sort((a, b) => String(a.ses.start_time).localeCompare(String(b.ses.start_time)))
                .map(({ s, ses }, i) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg border p-2">
                    <Badge variant="secondary" className="tabular-nums">{String(ses.start_time).slice(0, 5)}</Badge>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{s.name}</div>
                      <div className="truncate text-xs text-muted-foreground">{ses.theme || s.theme}</div>
                    </div>
                  </div>
                ))}
              {!speakers.some((s) => (s.sessions || []).some((x) => x.date === activeDay)) && (
                <p className="text-xs text-muted-foreground">Nenhuma demonstração reservada neste dia ainda.</p>
              )}
            </CardContent>
          </Card>
        )}
      </main>

      {/* Modal do tema + duração do horário */}
      <Dialog open={!!slotDialog} onOpenChange={(o) => !o && setSlotDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Agendar demonstração — {slotDialog ? `${dayLabel(slotDialog.date).day}/${dayLabel(slotDialog.date).month} às ${slotDialog.time}` : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label className="text-xs">Tempo de duração *</Label>
              {fixedDuration && (
                <p className="rounded-lg border bg-muted px-3 py-2 text-sm font-medium">
                  {minutesLabel(fixedDuration)} — definido pela organização do evento
                </p>
              )}
              <div className={cn("grid grid-cols-3 gap-2", fixedDuration && "hidden")}>
                {DURATION_OPTIONS.map((d) => {
                  const max = slotDialog ? maxDurationAt(slotDialog.date, slotDialog.time) : 180;
                  const disabled = d > max;
                  const active = slotDialog?.duration === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSlotDialog((cur) => (cur ? { ...cur, duration: d } : cur))}
                      className={cn(
                        "rounded-lg border px-2 py-2 text-sm font-medium transition-colors",
                        disabled && "cursor-not-allowed border-dashed bg-muted text-muted-foreground",
                        !disabled && active && "border-emerald-600 bg-emerald-600 text-white",
                        !disabled && !active && "bg-card hover:bg-accent",
                      )}
                    >
                      {durationLabel(d)}
                    </button>
                  );
                })}
              </div>
              {slotDialog && (
                <p className="text-[11px] text-muted-foreground">
                  Das {slotDialog.time} às {fromMin((toMin(slotDialog.time) || 0) + slotDialog.duration)}
                  {gapText ? ` — depois há ${gapText} antes da próxima demonstração.` : "."}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label className="text-xs">Tema *</Label>
              <Textarea
                rows={3}
                value={slotDialog?.theme ?? ""}
                onChange={(e) => setSlotDialog((cur) => (cur ? { ...cur, theme: e.target.value } : cur))}
                placeholder="Ex.: Fluxo digital completo em prótese total"
              />
              <p className="text-[11px] text-muted-foreground">Aparece na TV do estande junto ao seu nome e QR Code.</p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            {slotDialog?.existing ? (
              <Button variant="outline" onClick={removeSlot} disabled={saving} className="text-destructive">
                <Trash2 className="mr-1.5 h-4 w-4" /> Liberar horário
              </Button>
            ) : <span />}
            <Button onClick={confirmSlot} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />} OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de novo palestrante */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Adicionar novo palestrante</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Nome completo *</Label>
              <Input value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} placeholder="Dr. Nome Sobrenome" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">E-mail</Label>
                <Input type="email" value={newForm.email} onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">Data de nascimento</Label>
                <Input type="date" value={newForm.birth_date} onChange={(e) => setNewForm({ ...newForm, birth_date: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">Área de atuação</Label>
                <Select value={newForm.area_atuacao} onValueChange={(v) => setNewForm({ ...newForm, area_atuacao: v })}>
                  <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                  <SelectContent>
                    {AREA_ATUACAO_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Especialidade</Label>
                <Select value={newForm.specialty} onValueChange={(v) => setNewForm({ ...newForm, specialty: v })}>
                  <SelectTrigger><SelectValue placeholder="Selecione..." /></SelectTrigger>
                  <SelectContent>
                    {ESPECIALIDADE_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Registro profissional (CRO)</Label>
                <Input value={newForm.cro} onChange={(e) => setNewForm({ ...newForm, cro: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">Plataforma de cursos</Label>
                <Input value={newForm.course_platform} onChange={(e) => setNewForm({ ...newForm, course_platform: e.target.value })} placeholder="Hotmart, Kiwify, Astron..." />
              </div>
            </div>
            <div>
              <Label className="text-xs">WhatsApp</Label>
              <div className="flex gap-2">
                <Select value={newForm.wa_ddi} onValueChange={(v) => setNewForm({ ...newForm, wa_ddi: v })}>
                  <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DDI_OPTIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input value={newForm.wa_number} onChange={(e) => setNewForm({ ...newForm, wa_number: e.target.value })} placeholder="DDD + número" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Instagram</Label>
              <Input value={newForm.instagram} onChange={(e) => setNewForm({ ...newForm, instagram: e.target.value })} placeholder="@perfil" />
            </div>
            <div>
              <Label className="text-xs">Mini CV</Label>
              <Textarea rows={4} value={newForm.mini_bio} onChange={(e) => setNewForm({ ...newForm, mini_bio: e.target.value })} placeholder="Formação, experiência, cursos ministrados..." />
            </div>
            <div>
              <Label className="text-xs">Foto</Label>
              <div className="flex items-center gap-3">
                {newPhoto && <img src={URL.createObjectURL(newPhoto)} alt="" className="h-14 w-14 rounded-full border object-cover" />}
                <Input type="file" accept="image/*" onChange={(e) => setNewPhoto(e.target.files?.[0] ?? null)} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancelar</Button>
            <Button onClick={createProfessional} disabled={creating}>
              {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Cadastrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
