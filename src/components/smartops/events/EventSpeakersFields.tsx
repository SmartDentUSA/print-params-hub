import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Plus, X, Trash2 } from "lucide-react";
import CoverImageUpload from "@/components/smartops/CoverImageUpload";
import PersonPicker from "@/components/smartops/PersonPicker";
import EventProductPicker from "@/components/smartops/events/EventProductPicker";
import EventInternalIndicators from "@/components/smartops/events/EventInternalIndicators";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  FIXED_DURATION_OPTIONS,
  GAP_OPTIONS,
  LANGUAGE_OPTIONS,
  PRESENTATION_TYPES,
  SEATING_OPTIONS,
  minutesLabel,
  seatingHasReservedSeats,
  type SpeakerRules,
} from "@/lib/eventSpeakerRules";

export type EventSpeakerSession = {
  date?: string;
  start_time?: string;
  end_time?: string;
  /** Tema informado pelo palestrante ao agendar o horário. */
  theme?: string;
  // Uso interno da equipe — o palestrante não vê nem altera.
  presentation_type?: string;
  seating?: string;
  reserved_seats?: number;
  language?: string;
  product_id?: string;
  product_name?: string;
};
export type EventSpeaker = {
  name?: string;
  theme?: string;
  instagram?: string;
  photo_url?: string;
  mini_cv?: string;
  /** Imagem da aula: entra como fundo (hero) atrás da foto nas artes geradas. */
  lesson_image_url?: string;
  professional_id?: string;
  sessions?: EventSpeakerSession[];
};
export type EventPartnerBrand = { name?: string; instagram?: string };

/** Normaliza @handle (sem URL, sem @ duplicado). */
export function normalizeHandle(v?: string | null): string {
  const raw = String(v || "").trim();
  if (!raw) return "";
  const cleaned = raw
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/\/+$/, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, "");
  return cleaned ? `@${cleaned}` : "";
}

export default function EventSpeakersFields({
  speakers,
  rules,
  partnerBrands,
  instagramHandle,
  audienceAreas = [],
  audienceSpecialties = [],
  onChange,
}: {
  speakers: EventSpeaker[];
  rules: SpeakerRules;
  partnerBrands: EventPartnerBrand[];
  instagramHandle?: string | null;
  audienceAreas?: string[];
  audienceSpecialties?: string[];
  onChange: (patch: {
    speakers?: EventSpeaker[];
    speaker_rules?: SpeakerRules;
    partner_brands?: EventPartnerBrand[];
    instagram_handle?: string;
  }) => void;
}) {
  const list = speakers || [];
  const brands = partnerBrands || [];

  const patchSpeaker = (i: number, patch: Partial<EventSpeaker>) =>
    onChange({ speakers: list.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });

  const patchSession = (i: number, si: number, patch: Partial<EventSpeakerSession>) =>
    patchSpeaker(i, {
      sessions: (list[i].sessions || []).map((s, idx) => (idx === si ? { ...s, ...patch } : s)),
    });

  return (
    <div className="space-y-4 border rounded-md p-3">
      <EventInternalIndicators speakers={list} areas={audienceAreas} specialties={audienceSpecialties} />
      <div>
        <Label className="text-sm font-semibold">Instagram do evento</Label>
        <Input
          value={instagramHandle || ""}
          onChange={(e) => onChange({ instagram_handle: e.target.value })}
          onBlur={(e) => onChange({ instagram_handle: normalizeHandle(e.target.value) })}
          placeholder="@congresso_exemplo"
        />
        <p className="text-[11px] text-muted-foreground pt-1">
          Usado nas copies de redes sociais para marcar o perfil oficial do congresso.
        </p>
      </div>

      <div className="space-y-2 rounded-md border bg-muted/30 p-3">
        <Label className="text-sm font-semibold">Regras do autoagendamento dos palestrantes</Label>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <Label className="text-xs" htmlFor="speaker-rule-gap">Intervalo entre apresentações</Label>
            <Select
              value={String(rules.gap_minutes)}
              onValueChange={(v) => onChange({ speaker_rules: { ...rules, gap_minutes: Number(v) } })}
            >
              <SelectTrigger id="speaker-rule-gap"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[...new Set([...GAP_OPTIONS, rules.gap_minutes])].sort((a, b) => a - b).map((g) => (
                  <SelectItem key={g} value={String(g)}>{g === 0 ? "Sem intervalo" : minutesLabel(g)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs" htmlFor="speaker-rule-duration">Tempo de apresentação</Label>
            <Select
              value={rules.duration_minutes ? String(rules.duration_minutes) : "livre"}
              onValueChange={(v) =>
                onChange({ speaker_rules: { ...rules, duration_minutes: v === "livre" ? null : Number(v) } })
              }
            >
              <SelectTrigger id="speaker-rule-duration"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="livre">Palestrante escolhe (30 min a 3 horas)</SelectItem>
                {[...new Set([...FIXED_DURATION_OPTIONS, ...(rules.duration_minutes ? [rules.duration_minutes] : [])])]
                  .sort((a, b) => a - b)
                  .map((d) => (
                    <SelectItem key={d} value={String(d)}>{minutesLabel(d)}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Valem para a página em que os palestrantes escolhem os horários. Horários já agendados não são alterados.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-semibold">Palestrantes / demonstrações</Label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange({ speakers: [...list, { sessions: [{}] }] })}
          >
            <Plus className="h-4 w-4 mr-1" /> Palestrante
          </Button>
        </div>

        {list.length === 0 && (
          <p className="text-xs text-muted-foreground">Nenhum palestrante cadastrado.</p>
        )}

        {list.map((sp, i) => (
          <div key={i} className="border rounded-md p-3 space-y-3 bg-muted/30">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="secondary">Palestrante {i + 1}</Badge>
                <PersonPicker
                  label="Usar cadastro existente"
                  onSelect={(person) =>
                    patchSpeaker(i, {
                      name: person.name,
                      instagram: person.instagram || sp.instagram || "",
                      photo_url: person.photo_url || sp.photo_url || "",
                      mini_cv: person.mini_bio || sp.mini_cv || "",
                       professional_id:
                         person.source === "professional" || person.source === "kol"
                           ? person.id.replace(/^prof:/, "")
                           : sp.professional_id,
                    })
                  }
                />
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => onChange({ speakers: list.filter((_, idx) => idx !== i) })}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Nome</Label>
                <Input
                  value={sp.name || ""}
                  onChange={(e) => patchSpeaker(i, { name: e.target.value })}
                  placeholder="Dr. Nome Sobrenome"
                />
              </div>
              <div>
                <Label className="text-xs">@Instagram</Label>
                <Input
                  value={sp.instagram || ""}
                  onChange={(e) => patchSpeaker(i, { instagram: e.target.value })}
                  onBlur={(e) => patchSpeaker(i, { instagram: normalizeHandle(e.target.value) })}
                  placeholder="@dr.nome"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs">Mini CV do profissional</Label>
              <Textarea
                value={sp.mini_cv || ""}
                onChange={(e) => patchSpeaker(i, { mini_cv: e.target.value })}
                rows={3}
                placeholder="Formação, especialidade e experiência profissional"
              />
              <p className="text-[11px] text-muted-foreground pt-1">
                Preenchido automaticamente ao selecionar um perfil e exibido abaixo do nome nas artes.
              </p>
            </div>

            <div>
              <Label className="text-xs">Tema da demonstração</Label>
              <Input
                value={sp.theme || ""}
                onChange={(e) => patchSpeaker(i, { theme: e.target.value })}
                placeholder="Ex: Fluxo digital chairside em coroa unitária"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Datas e horários</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => patchSpeaker(i, { sessions: [...(sp.sessions || []), {}] })}
                >
                  <Plus className="h-3 w-3 mr-1" /> data / horário
                </Button>
              </div>
              {(sp.sessions || []).map((se, si) => (
                <div key={si} className="space-y-2 rounded-md border bg-background p-2">
                  <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Data</Label>
                      <Input
                        type="date"
                        value={se.date || ""}
                        onChange={(e) => patchSession(i, si, { date: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Início</Label>
                      <Input
                        type="time"
                        value={se.start_time || ""}
                        onChange={(e) => patchSession(i, si, { start_time: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Fim</Label>
                      <Input
                        type="time"
                        value={se.end_time || ""}
                        onChange={(e) => patchSession(i, si, { end_time: e.target.value })}
                      />
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        patchSpeaker(i, { sessions: (sp.sessions || []).filter((_, idx) => idx !== si) })
                      }
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <div>
                    <Label className="text-[10px] text-muted-foreground">Tema desta palestra</Label>
                    <Input
                      value={se.theme || ""}
                      onChange={(e) => patchSession(i, si, { theme: e.target.value })}
                      placeholder="Informado pelo palestrante ao agendar"
                    />
                  </div>
                  <div className="space-y-2 rounded-md bg-muted/40 p-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Uso interno — o palestrante não vê
                    </p>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Tipo de apresentação</Label>
                        <Select
                          value={se.presentation_type || ""}
                          onValueChange={(v) => patchSession(i, si, { presentation_type: v })}
                        >
                          <SelectTrigger aria-label="Tipo de apresentação"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                          <SelectContent>
                            {PRESENTATION_TYPES.map((t) => (
                              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Idioma</Label>
                        <Select value={se.language || ""} onValueChange={(v) => patchSession(i, si, { language: v })}>
                          <SelectTrigger aria-label="Idioma"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                          <SelectContent>
                            {LANGUAGE_OPTIONS.map((l) => (
                              <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Lugares</Label>
                        <Select
                          value={se.seating || ""}
                          onValueChange={(v) =>
                            patchSession(i, si, {
                              seating: v,
                              reserved_seats: seatingHasReservedSeats(v) ? se.reserved_seats : undefined,
                            })
                          }
                        >
                          <SelectTrigger aria-label="Lugares"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                          <SelectContent>
                            {SEATING_OPTIONS.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {seatingHasReservedSeats(se.seating) && (
                        <div>
                          <Label className="text-[10px] text-muted-foreground">Quantidade de lugares reservados</Label>
                          <Input
                            type="number"
                            min={1}
                            value={se.reserved_seats ?? ""}
                            onChange={(e) => {
                              const n = Math.floor(Number(e.target.value));
                              patchSession(i, si, { reserved_seats: e.target.value && n > 0 ? n : undefined });
                            }}
                            placeholder="Ex: 20"
                          />
                        </div>
                      )}
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground">Produto do portfólio</Label>
                      <EventProductPicker
                        productId={se.product_id}
                        productName={se.product_name}
                        onChange={(id, name) =>
                          patchSession(i, si, { product_id: id || undefined, product_name: name || undefined })
                        }
                      />
                    </div>
                  </div>
                </div>
              ))}
              {!(sp.sessions || []).length && (
                <p className="text-[11px] text-muted-foreground">Nenhuma data adicionada.</p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Foto do palestrante</Label>
                <CoverImageUpload
                  value={sp.photo_url || ""}
                  onChange={(url) => patchSpeaker(i, { photo_url: url })}
                />
              </div>
              <div>
                <Label className="text-xs">Imagem da aula (fundo do card)</Label>
                <CoverImageUpload
                  value={sp.lesson_image_url || ""}
                  onChange={(url) => patchSpeaker(i, { lesson_image_url: url })}
                />
                <p className="text-[11px] text-muted-foreground pt-1">
                  Entra atrás da foto nas artes (carrossel e stories) para mostrar o que será ensinado.
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-semibold">Marcas parceiras</Label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange({ partner_brands: [...brands, {}] })}
          >
            <Plus className="h-4 w-4 mr-1" /> Marca
          </Button>
        </div>
        {brands.length === 0 && (
          <p className="text-xs text-muted-foreground">Nenhuma marca parceira cadastrada.</p>
        )}
        {brands.map((b, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
            <div>
              <Label className="text-[10px] text-muted-foreground">Marca</Label>
              <Input
                value={b.name || ""}
                onChange={(e) =>
                  onChange({ partner_brands: brands.map((x, idx) => (idx === i ? { ...x, name: e.target.value } : x)) })
                }
                placeholder="Ex: Rayshape"
              />
            </div>
            <div>
              <Label className="text-[10px] text-muted-foreground">@Instagram</Label>
              <Input
                value={b.instagram || ""}
                onChange={(e) =>
                  onChange({
                    partner_brands: brands.map((x, idx) => (idx === i ? { ...x, instagram: e.target.value } : x)),
                  })
                }
                onBlur={(e) =>
                  onChange({
                    partner_brands: brands.map((x, idx) =>
                      idx === i ? { ...x, instagram: normalizeHandle(e.target.value) } : x,
                    ),
                  })
                }
                placeholder="@rayshape3d"
              />
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => onChange({ partner_brands: brands.filter((_, idx) => idx !== i) })}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
