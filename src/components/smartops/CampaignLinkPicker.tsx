import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { shortenUrl } from "@/utils/shortLink";
import { buildLiaUrl } from "@/lib/attendanceChannel";
import { isCommercialCampaignForm, isWhatsAppGroupLink } from "@/lib/commercialCampaignForm";
import { ProductSimulatorsPanel } from "./ProductSimulatorsPanel";
import { originForCampaignChannel, withClickOrigin } from "@/lib/clickOrigin";
import {
  ALL_LINK_SECTIONS,
  simulatorOnly,
  sectionsToFetch,
  type LinkSectionKey,
} from "@/lib/social/groupLinkSections";
import { MessageCircle, Users, GraduationCap, Link2, RefreshCw, Plus, CornerDownLeft, Pencil, Trash2, Loader2, FileText, Layout } from "lucide-react";

type Channel = "sms" | "whatsapp" | "whatsapp_groups";

interface CampaignLink {
  id: string;
  nome: string;
  url: string;
  url_curta: string | null;
  source: "disparopro" | "manual";
  channels: Channel[];
}

interface Props {
  channel: Channel;
  onInsert: (text: string) => void;
  /** Lists to show. Defaults to every list. */
  sections?: LinkSectionKey[];
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string) ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string);

const CHANNEL_LABEL: Record<Channel, string> = {
  sms: "SMS",
  whatsapp: "WhatsApp",
  whatsapp_groups: "Grupos WA",
};

const SHORT_LINK_DOMAIN = "https://s.smartdent.com.br";

interface FormShortLink {
  id: string;
  name: string;
  slug: string;
  short_code: string;
  default_target: "form" | "landing_page" | "whatsapp" | "sdr";
  url: string;
  click_count: number;
}

async function fetchFormShortLinks(): Promise<FormShortLink[]> {
  const { data: links, error: linksError } = await (supabase as any)
    .from("smartops_short_links")
    .select("short_code, form_slug, default_target, click_count");
  if (linksError || !links) {
    console.error("[fetchFormShortLinks] links", linksError);
    return [];
  }
  const slugs = links.map((l: any) => l.form_slug).filter(Boolean);
  if (slugs.length === 0) return [];
  const { data: forms, error: formsError } = await (supabase as any)
    .from("smartops_forms")
    .select("id, name, slug")
    .in("slug", slugs);
  if (formsError || !forms) {
    console.error("[fetchFormShortLinks] forms", formsError);
    return [];
  }
  const formBySlug = Object.fromEntries((forms as any[]).map((f: any) => [f.slug, f]));
  return (links as any[])
    .map((l: any) => {
      const form = formBySlug[l.form_slug];
      if (!form) return null;
      return {
        id: `${l.form_slug}-${l.default_target}`,
        name: form.name,
        slug: form.slug,
        short_code: l.short_code,
        default_target: l.default_target as FormShortLink["default_target"],
        click_count: Number(l.click_count) || 0,
        url: `${SHORT_LINK_DOMAIN}/${l.short_code}`,
      };
    })
    .filter(Boolean) as FormShortLink[];
}

const PUBLIC_SITE = "https://www.smartdent.com.br";

interface DynamicLink {
  id: string;
  name: string;
  target: string;
  utm: string;
}

async function fetchChatLinks(): Promise<DynamicLink[]> {
  const { data } = await (supabase as any)
    .from("smartops_forms")
    .select("id, name")
    .eq("active", true)
    .order("name");
  return ((data ?? []) as any[]).map((f) => ({
    id: f.id,
    name: f.name,
    target: buildLiaUrl({ formId: f.id, base: PUBLIC_SITE }) + "&utm_source=campanha&utm_medium=whatsapp_lia",
    utm: "",
  }));
}

/** Formulários ativos de campanha comercial: cada um oferece um simulador por produto do catálogo. */
async function fetchCommercialForms(): Promise<{ id: string; name: string }[]> {
  const { data } = await (supabase as any)
    .from("smartops_forms")
    .select("id, name, is_commercial_campaign")
    .eq("active", true)
    .order("name");
  return ((data ?? []) as any[]).filter(isCommercialCampaignForm).map((f) => ({ id: f.id, name: f.name }));
}

interface GroupLink {
  url: string;
  forms: string[];
}

/** Convites de grupo (chat.whatsapp.com) salvos no editor dos formulários ativos, um por grupo. */
async function fetchGroupLinks(): Promise<GroupLink[]> {
  const { data } = await (supabase as any)
    .from("smartops_forms")
    .select("name, success_redirect_url")
    .eq("active", true)
    .ilike("success_redirect_url", "https://chat.whatsapp.com/%")
    .order("name");
  const byUrl = new Map<string, GroupLink>();
  for (const f of (data ?? []) as any[]) {
    const url = String(f.success_redirect_url ?? "").trim().replace(/\/+$/, "");
    if (!isWhatsAppGroupLink(url)) continue;
    const item = byUrl.get(url) ?? { url, forms: [] };
    item.forms.push(f.name);
    byUrl.set(url, item);
  }
  return [...byUrl.values()];
}

async function fetchCourseLinks(): Promise<DynamicLink[]> {
  const [{ data: prof }, { data: sd }] = await Promise.all([
    (supabase as any)
      .from("professional_courses")
      .select("id, title, source_smartops_course_id")
      .eq("public_visible", true)
      .eq("status", "publicado"),
    (supabase as any)
      .from("smartops_courses")
      .select("id, title")
      .eq("recommend_on_instructor_card", true)
      .eq("active", true),
  ]);
  const copied = new Set(((prof ?? []) as any[]).map((p) => p.source_smartops_course_id).filter(Boolean));
  const all = [
    ...((prof ?? []) as any[]),
    ...((sd ?? []) as any[]).filter((s) => !copied.has(s.id)),
  ];
  return all
    .map((c) => ({
      id: c.id,
      name: c.title,
      target: `${PUBLIC_SITE}/base-conhecimento?tab=cursos&curso=${encodeURIComponent(c.id)}`,
      utm: "",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchLinks(channel: Channel): Promise<CampaignLink[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? SUPABASE_ANON;
  const res = await fetch(
    `${SUPABASE_URL}/functions/v1/disparopro-sync-links?channel=${encodeURIComponent(channel)}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON,
      },
    },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const items = Array.isArray(json) ? json : json?.links ?? json?.data ?? [];
  return items as CampaignLink[];
}

export function CampaignLinkPicker({ channel, onInsert, sections }: Props) {
  const activeSections = sections ?? ALL_LINK_SECTIONS;
  const has = (s: LinkSectionKey) => activeSections.includes(s);
  const need = sectionsToFetch(activeSections);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formLinksLoading, setFormLinksLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [links, setLinks] = useState<CampaignLink[]>([]);
  const [formLinks, setFormLinks] = useState<FormShortLink[]>([]);
  const [chatLinks, setChatLinks] = useState<DynamicLink[]>([]);
  const [courseLinks, setCourseLinks] = useState<DynamicLink[]>([]);
  const [groupLinks, setGroupLinks] = useState<GroupLink[]>([]);
  const [shortening, setShortening] = useState<string | null>(null);
  const [commercialForms, setCommercialForms] = useState<{ id: string; name: string }[]>([]);
  const [showProductSims, setShowProductSims] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<CampaignLink | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setLinks(await fetchLinks(channel));
    } catch (e: any) {
      toast.error("Falha ao carregar links: " + (e?.message ?? String(e)));
    } finally {
      setLoading(false);
    }
  };

  const loadFormLinks = async () => {
    setFormLinksLoading(true);
    try {
      setFormLinks(await fetchFormShortLinks());
    } catch (e: any) {
      toast.error("Falha ao carregar links de formulários: " + (e?.message ?? String(e)));
    } finally {
      setFormLinksLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (need.disparo) load();
    if (need.shortLinks) loadFormLinks();
    if (need.chat) fetchChatLinks().then(setChatLinks).catch(() => setChatLinks([]));
    if (need.courses) fetchCourseLinks().then(setCourseLinks).catch(() => setCourseLinks([]));
    if (need.groups) fetchGroupLinks().then(setGroupLinks).catch(() => setGroupLinks([]));
    if (has("simulator")) fetchCommercialForms().then(setCommercialForms).catch(() => setCommercialForms([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, channel]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const { data, error } = await supabase.functions.invoke("disparopro-sync-links", {
        body: { action: "sync" },
      });
      if (error) throw error;
      const count = (data as any)?.imported ?? (data as any)?.count;
      toast.success(count != null ? `Sincronizado: ${count} links` : "Sincronizado");
      await load();
    } catch (e: any) {
      toast.error("Falha no sync: " + (e?.message ?? String(e)));
    } finally {
      setSyncing(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Desativar este link?")) return;
    try {
      const { error } = await supabase.functions.invoke("disparopro-sync-links", {
        body: { action: "delete", id },
      });
      if (error) throw error;
      toast.success("Link removido");
      await load();
    } catch (e: any) {
      toast.error("Falha ao remover: " + (e?.message ?? String(e)));
    }
  };

  const handleInsert = (link: CampaignLink) => {
    onInsert(withClickOrigin(link.url_curta || link.url, originForCampaignChannel(channel)));
    setOpen(false);
  };

  // Links curtos oficiais levam a origem do canal (?o=sms, ?o=whatsapp, ?o=grupos) para o rastreio.
  const handleInsertFormLink = (link: FormShortLink) => {
    onInsert(withClickOrigin(link.url, originForCampaignChannel(channel)));
    setOpen(false);
  };

  const handleInsertDynamic = async (key: string, link: DynamicLink) => {
    setShortening(key);
    try {
      const short = await shortenUrl(link.target);
      onInsert(short);
      setOpen(false);
    } finally {
      setShortening(null);
    }
  };

  const openEditor = (link: CampaignLink | null) => {
    setEditing(link);
    setEditorOpen(true);
  };

  const disparoLinks = links.filter((l) => l.source === "disparopro");
  const manualLinks = links.filter((l) => l.source === "manual");
  const formSectionLinks = formLinks.filter((l) => l.default_target === "form");
  const landingSectionLinks = formLinks.filter((l) => l.default_target === "landing_page");
  const simulatorSectionLinks = simulatorOnly(formLinks);
  const sdrSectionLinks = formLinks.filter((l) => l.default_target === "sdr");

  const visibleLinkCount =
    (has("disparopro") ? disparoLinks.length : 0) +
    (has("manual") ? manualLinks.length : 0) +
    (has("forms") ? formSectionLinks.length : 0) +
    (has("landing") ? landingSectionLinks.length : 0) +
    (has("simulator") ? simulatorSectionLinks.length : 0) + (has("sdr") ? sdrSectionLinks.length : 0) +
    (has("groups") ? groupLinks.length : 0) +
    (has("chat") ? chatLinks.length : 0) +
    (has("courses") ? courseLinks.length : 0);

  const fetching = (need.disparo && loading) || (need.shortLinks && formLinksLoading);

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" type="button">
            <Link2 className="w-3.5 h-3.5" />
            Links
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[420px] p-0" align="end">
          {need.disparo && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b">
              <Button
                size="sm"
                variant="ghost"
                onClick={handleSync}
                disabled={syncing}
                type="button"
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Sincronizar DisparoPro
              </Button>
              <Button size="sm" variant="outline" onClick={() => openEditor(null)} type="button">
                <Plus className="w-3.5 h-3.5" /> Novo
              </Button>
            </div>
          )}

          {has("simulator") && commercialForms.length > 0 && (
            <div className="border-b px-3 py-2">
              <button
                type="button"
                className="flex w-full items-center justify-between text-xs font-medium"
                onClick={() => setShowProductSims((v) => !v)}
              >
                <span className="inline-flex items-center gap-1.5"><MessageCircle className="w-3 h-3" /> Simulador por produto (campanhas comerciais)</span>
                <span className="text-muted-foreground">{showProductSims ? "Fechar" : "Abrir"}</span>
              </button>
              {showProductSims && (
                <div className="mt-2">
                  <ProductSimulatorsPanel
                    forms={commercialForms}
                    officialSdr={has("sdr")}
                    origin={originForCampaignChannel(channel)}
                    listClassName="max-h-[260px] overflow-y-auto rounded-md border"
                    onInsert={(url) => {
                      onInsert(url);
                      setOpen(false);
                    }}
                  />
                </div>
              )}
            </div>
          )}
          <div className={showProductSims ? "hidden" : "max-h-[420px] overflow-y-auto"}>
            {fetching && visibleLinkCount === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
              </div>
            ) : visibleLinkCount === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                Nenhum link para este canal.
              </div>
            ) : (
              <>
                {has("disparopro") && disparoLinks.length > 0 && (
                  <LinkSection
                    label="DisparoPro"
                    badgeVariant="default"
                    links={disparoLinks}
                    onInsert={handleInsert}
                    onEdit={openEditor}
                    onDelete={handleDelete}
                  />
                )}
                {has("manual") && manualLinks.length > 0 && (
                  <LinkSection
                    label="Manual"
                    badgeVariant="secondary"
                    links={manualLinks}
                    onInsert={handleInsert}
                    onEdit={openEditor}
                    onDelete={handleDelete}
                  />
                )}
                {has("forms") && formSectionLinks.length > 0 && (
                  <ShortLinkSection
                    label="Formulários"
                    icon={<FileText className="w-3 h-3" />}
                    links={formSectionLinks}
                    onInsert={handleInsertFormLink}
                  />
                )}
                {has("landing") && landingSectionLinks.length > 0 && (
                  <ShortLinkSection
                    label="Landing Pages"
                    icon={<Layout className="w-3 h-3" />}
                    links={landingSectionLinks}
                    onInsert={handleInsertFormLink}
                  />
                )}
                {has("simulator") && simulatorSectionLinks.length > 0 && (
                  <ShortLinkSection
                    label="Simulador WhatsApp"
                    icon={<MessageCircle className="w-3 h-3" />}
                    links={simulatorSectionLinks}
                    onInsert={handleInsertFormLink}
                  />
                )}
                {has("sdr") && sdrSectionLinks.length > 0 && (
                  <ShortLinkSection
                    label="SDR WhatsApp oficial"
                    icon={<MessageCircle className="w-3 h-3" />}
                    links={sdrSectionLinks}
                    onInsert={handleInsertFormLink}
                  />
                )}
                {has("groups") && groupLinks.length > 0 && (
                  <GroupLinkSection
                    links={groupLinks}
                    onInsert={(url) => {
                      onInsert(url);
                      setOpen(false);
                    }}
                  />
                )}
                {has("chat") && chatLinks.length > 0 && (
                  <DynamicLinkSection
                    label="Chat da Dra. LIA (formulários)"
                    icon={<MessageCircle className="w-3 h-3" />}
                    prefix="chat"
                    links={chatLinks}
                    busy={shortening}
                    onInsert={handleInsertDynamic}
                  />
                )}
                {has("courses") && courseLinks.length > 0 && (
                  <DynamicLinkSection
                    label="Páginas de informações de cursos"
                    icon={<GraduationCap className="w-3 h-3" />}
                    prefix="curso"
                    links={courseLinks}
                    busy={shortening}
                    onInsert={handleInsertDynamic}
                  />
                )}
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <LinkEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        link={editing}
        defaultChannel={channel}
        onSaved={async () => {
          setEditorOpen(false);
          await load();
        }}
      />
    </>
  );
}

function LinkSection({
  label,
  badgeVariant,
  links,
  onInsert,
  onEdit,
  onDelete,
}: {
  label: string;
  badgeVariant: "default" | "secondary";
  links: CampaignLink[];
  onInsert: (l: CampaignLink) => void;
  onEdit: (l: CampaignLink) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="py-1">
      <div className="px-3 py-1.5 flex items-center gap-2 sticky top-0 bg-popover">
        <Badge variant={badgeVariant} className="text-[10px]">{label}</Badge>
        <span className="text-xs text-muted-foreground">{links.length}</span>
      </div>
      <ul className="divide-y">
        {links.map((l) => {
          const display = l.url_curta || l.url;
          const editable = l.source === "manual";
          return (
            <li key={l.id} className="px-3 py-2 flex items-center gap-2 hover:bg-muted/40">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{l.nome}</div>
                <div className="text-xs text-muted-foreground truncate">{display}</div>
              </div>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => onInsert(l)} type="button" title="Inserir">
                <CornerDownLeft className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                onClick={() => onEdit(l)}
                disabled={!editable}
                type="button"
                title={editable ? "Editar" : "Somente links manuais"}
              >
                <Pencil className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-destructive"
                onClick={() => onDelete(l.id)}
                disabled={!editable}
                type="button"
                title={editable ? "Remover" : "Somente links manuais"}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ShortLinkSection({
  label,
  icon,
  links,
  onInsert,
}: {
  label: string;
  icon: import("react").ReactNode;
  links: FormShortLink[];
  onInsert: (l: FormShortLink) => void;
}) {
  return (
    <div className="py-1 border-t">
      <div className="px-3 py-1.5 flex items-center gap-2 sticky top-0 bg-popover">
        <Badge variant="outline" className="text-[10px] gap-1">{icon}{label}</Badge>
        <span className="text-xs text-muted-foreground">{links.length}</span>
      </div>
      <ul className="divide-y">
        {links.map((l) => (
          <li key={l.id} className="px-3 py-2 flex items-center gap-2 hover:bg-muted/40">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{l.name}</div>
              <div className="text-xs text-muted-foreground truncate">{l.url}</div>
            </div>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => onInsert(l)} type="button" title="Inserir">
              <CornerDownLeft className="w-3.5 h-3.5" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function GroupLinkSection({ links, onInsert }: { links: GroupLink[]; onInsert: (url: string) => void }) {
  return (
    <div className="py-1 border-t">
      <div className="px-3 py-1.5 flex items-center gap-2 sticky top-0 bg-popover">
        <Badge variant="outline" className="text-[10px] gap-1"><Users className="w-3 h-3" />Grupos de WhatsApp (formulários)</Badge>
        <span className="text-xs text-muted-foreground">{links.length}</span>
      </div>
      <ul className="divide-y">
        {links.map((l) => (
          <li key={l.url} className="px-3 py-2 flex items-center gap-2 hover:bg-muted/40">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate" title={l.forms.join(" · ")}>
                {l.forms[0]}{l.forms.length > 1 ? ` +${l.forms.length - 1}` : ""}
              </div>
              <div className="text-xs text-muted-foreground truncate">{l.url}</div>
            </div>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => onInsert(l.url)} type="button" title="Inserir">
              <CornerDownLeft className="w-3.5 h-3.5" />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DynamicLinkSection({
  label,
  icon,
  prefix,
  links,
  busy,
  onInsert,
}: {
  label: string;
  icon: import("react").ReactNode;
  prefix: string;
  links: DynamicLink[];
  busy: string | null;
  onInsert: (key: string, l: DynamicLink) => void;
}) {
  return (
    <div className="py-1 border-t">
      <div className="px-3 py-1.5 flex items-center gap-2 sticky top-0 bg-popover">
        <Badge variant="outline" className="text-[10px] gap-1">{icon}{label}</Badge>
        <span className="text-xs text-muted-foreground">{links.length}</span>
      </div>
      <ul className="divide-y">
        {links.map((l) => {
          const key = `${prefix}-${l.id}`;
          return (
            <li key={key} className="px-3 py-2 flex items-center gap-2 hover:bg-muted/40">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{l.name}</div>
                <div className="text-xs text-muted-foreground truncate">Link curto gerado ao inserir</div>
              </div>
              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => onInsert(key, l)} disabled={busy === key} type="button" title="Inserir link curto">
                {busy === key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CornerDownLeft className="w-3.5 h-3.5" />}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function LinkEditor({
  open,
  onOpenChange,
  link,
  defaultChannel,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  link: CampaignLink | null;
  defaultChannel: Channel;
  onSaved: () => void;
}) {
  const [nome, setNome] = useState("");
  const [url, setUrl] = useState("");
  const [urlCurta, setUrlCurta] = useState("");
  const [channels, setChannels] = useState<Channel[]>([defaultChannel]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNome(link?.nome ?? "");
      setUrl(link?.url ?? "");
      setUrlCurta(link?.url_curta ?? "");
      setChannels(link?.channels?.length ? link.channels : [defaultChannel]);
    }
  }, [open, link, defaultChannel]);

  const toggle = (c: Channel) => {
    setChannels((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const save = async () => {
    if (!nome.trim() || !url.trim()) {
      toast.error("Nome e URL são obrigatórios");
      return;
    }
    if (!channels.length) {
      toast.error("Selecione ao menos um canal");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        action: "save",
        link: {
          ...(link?.id ? { id: link.id } : {}),
          nome: nome.trim(),
          url: url.trim(),
          url_curta: urlCurta.trim() || null,
          channels,
        },
      };
      const { error } = await supabase.functions.invoke("disparopro-sync-links", { body: payload });
      if (error) throw error;
      toast.success("Link salvo");
      onSaved();
    } catch (e: any) {
      toast.error("Falha ao salvar: " + (e?.message ?? String(e)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{link ? "Editar link" : "Novo link"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">Nome *</Label>
            <Input value={nome} onChange={(e) => setNome(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">URL *</Label>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." />
          </div>
          <div>
            <Label className="text-xs">URL curta (opcional — link trackado)</Label>
            <Input value={urlCurta} onChange={(e) => setUrlCurta(e.target.value)} placeholder="https://bit.ly/..." />
          </div>
          <div>
            <Label className="text-xs">Disponível em</Label>
            <div className="flex gap-4 mt-1.5">
              {(["sms", "whatsapp", "whatsapp_groups"] as Channel[]).map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox checked={channels.includes(c)} onCheckedChange={() => toggle(c)} />
                  {CHANNEL_LABEL[c]}
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} type="button">Cancelar</Button>
          <Button onClick={save} disabled={saving} type="button">
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default CampaignLinkPicker;