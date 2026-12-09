// Coordenadas por cidade (tabela do IBGE embutida) e distância entre cidades. Regras puras, sem rede,
// exceto `cepCity` (ViaCEP). Usado para achar depoimentos, profissionais e clientes num raio em km.
import { BR_MUNICIPIOS } from "./br-municipios.ts";

export type City = { nome: string; uf: string; lat: number; lng: number };
export const RADIUS_KM = 30;

const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "BAURU (SP)", "Bauru - SP" e "Bauru" são a mesma cidade. */
export function cityKey(s: unknown): string { return fold(String(s ?? "").replace(/\([^)]*\)/g, "").replace(/\s[-/]\s*[A-Za-z]{2}\s*$/, "")); }

let ALL: City[] | null = null;
let BY_KEY: Map<string, City[]> | null = null;
function load(): { all: City[]; byKey: Map<string, City[]> } {
  if (!ALL || !BY_KEY) {
    ALL = BR_MUNICIPIOS.split(";").map((r) => { const [nome, uf, lat, lng] = r.split("|"); return { nome, uf, lat: Number(lat), lng: Number(lng) }; });
    BY_KEY = new Map();
    for (const c of ALL) { const k = cityKey(c.nome); BY_KEY.set(k, [...(BY_KEY.get(k) ?? []), c]); }
  }
  return { all: ALL, byKey: BY_KEY };
}

/** Cidade com coordenada. Sem UF só resolve quando o nome existe em um único estado (nunca chuta). */
export function findCity(city: unknown, uf?: unknown): City | null {
  const k = cityKey(city);
  if (!k) return null;
  const hits = load().byKey.get(k) ?? [];
  const u = String(uf ?? "").trim().toUpperCase();
  if (u.length === 2) return hits.find((c) => c.uf === u) ?? null;
  return hits.length === 1 ? hits[0] : null;
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** Cidades dentro do raio, da mais próxima para a mais distante (a própria cidade vem primeiro, com 0 km). */
export function citiesWithin(origin: City, km = RADIUS_KM): Array<City & { km: number }> {
  return load().all.map((c) => ({ ...c, km: Math.round(distanceKm(origin, c)) })).filter((c) => distanceKm(origin, c) <= km).sort((a, b) => a.km - b.km);
}

/** Distância em km entre a cidade de origem e outra cidade; null quando a outra não é reconhecida ou está fora do raio. */
export function kmWithin(origin: City, city: unknown, uf: unknown, km = RADIUS_KM): number | null {
  const c = findCity(city, uf);
  if (!c) return null;
  const d = distanceKm(origin, c);
  return d <= km ? Math.round(d) : null;
}

/** Cidade do CEP pelo ViaCEP; null se o CEP é inválido ou o serviço não responde. */
export async function cepCity(cep: unknown): Promise<City | null> {
  const digits = String(cep ?? "").replace(/\D/g, "");
  if (digits.length !== 8) return null;
  try {
    const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.erro ? null : findCity(j.localidade, j.uf);
  } catch { return null; }
}

export type NearIndex = Map<string, { nome: string; uf: string; km: number }>;
/** Índice das cidades dentro do raio, pela chave do nome. */
export function nearIndex(origin: City, km = RADIUS_KM): NearIndex {
  const idx: NearIndex = new Map();
  for (const c of citiesWithin(origin, km)) if (!idx.has(cityKey(c.nome))) idx.set(cityKey(c.nome), { nome: c.nome, uf: c.uf, km: c.km });
  return idx;
}
/** Cidade do cadastro dentro do raio: confere o nome e, quando informado, o estado. */
export function lookupNear(idx: NearIndex, city: unknown, uf?: unknown): { nome: string; uf: string; km: number } | null {
  const hit = idx.get(cityKey(city));
  if (!hit) return null;
  const u = String(uf ?? "").trim().toUpperCase();
  return u.length === 2 && u !== hit.uf ? null : hit;
}
