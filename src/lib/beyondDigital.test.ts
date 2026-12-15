import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BD_CASE_WORKFLOW_STAGES, bdCheckFile, bdCheckMediaKind, bdCheckSelection, bdMimeType, bdShareUrl } from './beyondDigital';

const L = { max_files: 10, photo_max_mb: 15, video_max_mb: 200 };
const MB = 1024 * 1024;

test('seletor de fotos aceita fotos e recusa vídeos', () => {
  assert.equal(bdCheckMediaKind({ name: 'a.HEIC', type: '' }, 'photo'), null);
  assert.match(bdCheckMediaKind({ name: 'a.mp4', type: 'video/mp4' }, 'photo')!, /apenas fotos/);
});

test('seletor de vídeos aceita vídeos e recusa fotos', () => {
  assert.equal(bdCheckMediaKind({ name: 'a.mov', type: '' }, 'video'), null);
  assert.match(bdCheckMediaKind({ name: 'a.png', type: 'image/png' }, 'video')!, /apenas vídeos/);
});

test('aceita fotos JPG/PNG/HEIC até 15 MB e vídeos MP4/MOV até 200 MB', () => {
  assert.equal(bdCheckFile({ name: 'a.jpg', type: 'image/jpeg', size: 15 * MB }, L), null);
  assert.equal(bdCheckFile({ name: 'a.mov', type: 'video/quicktime', size: 200 * MB }, L), null);
  assert.match(bdCheckFile({ name: 'a.jpg', type: 'image/jpeg', size: 15 * MB + 1 }, L)!, /até 15 MB/);
  assert.match(bdCheckFile({ name: 'a.mp4', type: 'video/mp4', size: 201 * MB }, L)!, /até 200 MB/);
  assert.match(bdCheckFile({ name: 'a.pdf', type: 'application/pdf', size: MB }, L)!, /JPG, PNG ou HEIC/);
});

test('foto HEIC sem tipo informado pelo celular é reconhecida pela extensão', () => {
  assert.equal(bdMimeType({ name: 'IMG_0001.HEIC', type: '' }), 'image/heic');
  assert.equal(bdCheckFile({ name: 'IMG_0001.HEIC', type: '', size: MB }, L), null);
});

test('no máximo 10 arquivos por participação', () => {
  const f = { name: 'a.png', type: 'image/png', size: MB };
  assert.equal(bdCheckSelection(Array(10).fill(f), L), null);
  assert.match(bdCheckSelection(Array(11).fill(f), L)!, /até 10 arquivos/);
});

test('caso clínico usa exatamente as sete etapas do fluxo digital', () => {
  assert.deepEqual(BD_CASE_WORKFLOW_STAGES.map((stage) => `${stage.number} ${stage.label}`), [
    '01 Digitalização',
    '02 Planejamento e CAD',
    '03 Preparação e CAM',
    '04 Manufatura',
    '05 Limpeza',
    '06 Pós-cura',
    '07 Acabamento e caracterização',
  ]);
});

test('link de divulgação para grupos leva a origem marcada', () => {
  assert.equal(bdShareUrl('CIOSP 2027'), 'https://www.smartdent.com.br/beyond-digital?utm_source=grupos&utm_medium=link&utm_campaign=ciosp-2027_beyond-digital');
});

test('link de participação abre o evento escolhido sem perder a origem dos grupos', () => {
  const url = new URL(bdShareUrl('CIOSP 2027', 'grupos', '1987fd7b-7a9f-4e57-975f-b3330ae3a133'));
  assert.equal(url.searchParams.get('evento'), '1987fd7b-7a9f-4e57-975f-b3330ae3a133');
  assert.equal(url.searchParams.get('utm_source'), 'grupos');
});
