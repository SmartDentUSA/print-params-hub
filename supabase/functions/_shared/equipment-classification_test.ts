import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { equipmentType, equipmentField } from './equipment-classification.ts';
import { parseProposalItems } from './piperun-field-map.ts';
for (const [n, t] of Object.entries({ 'INO 200 - BLZ':'scanner_intraoral', 'BLZ INO100 Plus':'scanner_intraoral', 'Medit i600':'scanner_intraoral', 'Scanner De Bancada Medit T310':'scanner_bancada', 'RayShape Edge Mini':'impressora_3d', 'Elegoo Mars Ultra 9K':'impressora_3d', 'ELEGOO Mercury Plus V2.0':'pos_cura', 'ShapeCure D':'pos_cura', 'Phrozen CURE+':'pos_cura', 'Pionext UV-02':'pos_cura', 'Asiga MAX':'impressora_3d', 'Shinning-3DAutoScan DS-EX':'scanner_bancada', 'Carestream CS3600':'scanner_intraoral' })) {
  Deno.test(`modelo determina tipo: ${n}`, () => assertEquals(equipmentType(n), t));
}
Deno.test('marca sozinha, acessórios e descrição misturada não identificam unidade', () => {
  for (const n of ['Medit', 'CABO BLZ - INO 200', 'BANDEJA ELEGOO MARS', 'Resina para impressora', 'Blocos De Dissilicato De Lítio Evolith CAD C14', 'FITA VEDAÇAO PARA PLACA MONOCROMATICA RAYSHAPE EDGE MINI', 'Formação Em Exocad', 'Anycubic', 'INO 200 - BLZ, Elegoo Mars Ultra 9K']) assertEquals(equipmentType(n), null);
});
Deno.test('proposta separa BLZ, Elegoo e Mercury sem trocar campos', () => {
  const p = parseProposalItems('INO 200 - BLZ, Elegoo Mars Ultra 9K, ELEGOO Mercury Plus V2.0');
  assertEquals(p.equipments.scanner, 'INO 200 - BLZ');
  assertEquals(p.equipments.impressora, 'Elegoo Mars Ultra 9K');
  assertEquals(p.equipments.pos_impressao, 'ELEGOO Mercury Plus V2.0');
});
Deno.test('Medit de bancada não entra no campo intraoral', () => {
  assertEquals(parseProposalItems('Scanner De Bancada Medit T310').equipments.scanner_bancada, 'Scanner De Bancada Medit T310');
  assertEquals(equipmentField('ELEGOO Mercury Plus V2.0'), 'equip_pos_impressao');
});
