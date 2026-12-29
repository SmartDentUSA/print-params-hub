/** Model before brand/category: a Mercury is not a printer merely because it is Elegoo. */
export type EquipmentType = 'scanner_intraoral' | 'scanner_bancada' | 'impressora_3d' | 'pos_cura' | 'notebook' | 'fresadora' | 'software_cad';
export function equipmentType(name: string, category = ''): EquipmentType | null {
  const n = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // An unsplit bundle cannot identify one physical unit or one serial.
  if (/[,;]|\bkit\b/.test(n)) return null;
  if (/(teflon|bandeja|resina|\bresin\b|vitality|filme|tanque|plataforma|ponteira|\bcapa\b|manga|treinamento|curso|imers|assinatura|garantia|frete|cartucho|isoprop|alcool|luva|\bfresa\b|\bcabo\b|vidro|suporte|\bfonte\b|\blcd\b|picker|refil|reposicao|\bpeca\b|filtro|\btela\b|\bblocos?\b|\bpontas?\b|\bfita\b|\bplaca\b|cristal|\bbase d|formacao|\bspray\b|\bpainel\b)/.test(n)) return null;
  if (/(mercury|shape\s*cure|pos\s*-?\s*cura|wash.*cure|nanoclean|smartwash|equipamento\s*uv|rayshape\s*cure|magnabox|lavadora|curadora|\bcure\s*(\+|box)|asiga cure|fabcure|nanocure|\bcuring\b|\buv\s*-?\s*0?2\b)/.test(n)) return 'pos_cura';
  if (/(\bt\s*[3-7]10\b|scanner.*bancada|bancada.*scanner|autoscan)/.test(n)) return 'scanner_bancada';
  if (/(scanner|\bino\s*[12]00\b|\bi\s*[5-9]00\b|trios|primescan|itero|aoralscan|\bcs\s*3[5-8]00\b|virtuo|omnicam|\bsirios\b|\bpanda p\d)/.test(n)) return 'scanner_intraoral';
  if (/(impressora|printer|edge\s*mini|\bmars\b|\bsaturn\b|photon|halot|miicraft|pionext|phrozen|prusa|\bsonic\b|asiga (max|pro|ultra)|anycubic mono|flashforge hunter)/.test(n)) return 'impressora_3d';
  if (/(notebook|avell|laptop)/.test(n)) return 'notebook';
  if (/(fresadora|milling)/.test(n)) return 'fresadora';
  if (/(exocad|dentalcad|\bcad\b|software|licenc)/.test(n) || category === 'Software CAD/CAM') return 'software_cad';
  if (category === 'Hardware') return 'notebook';
  return null;
}
export function equipmentField(name: string): string | null {
  const t = equipmentType(name);
  return t ? ({scanner_intraoral:'equip_scanner', scanner_bancada:'equip_scanner_bancada', impressora_3d:'equip_impressora', pos_cura:'equip_pos_impressao', notebook:'equip_notebook', fresadora:'equip_fresadora', software_cad:'equip_cad'} as const)[t] : null;
}
