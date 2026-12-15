import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_PHASES, MANUAL_STATE_OPTIONS, RESOURCE_STATES, isValidEventSlug, linesToList, normalizeEventSlug, parseBudget } from './eventInfrastructure';

test('ciclo de vida tem as dez fases na ordem definida', () => {
  assert.deepEqual(EVENT_PHASES.map((p) => p.label), [
    'Criação', 'Planejamento', 'Infraestrutura', 'Programação', 'Divulgação', 'Pré-evento',
    'Execução', 'Pós-evento', 'Conversão comercial', 'Inteligência e encerramento',
  ]);
});

test('recursos usam exatamente os seis estados definidos', () => {
  assert.deepEqual(Object.values(RESOURCE_STATES).map((s) => s.label).sort(), [
    'Configurado', 'Em validação', 'Erro', 'Homologado', 'Não aplicável', 'Pendente',
  ]);
});

test('homologado só existe como marcação manual; configurado e pendente não são marcáveis', () => {
  const manual = MANUAL_STATE_OPTIONS.map((o) => o.value as string);
  assert.ok(manual.includes('homologado'));
  assert.ok(!manual.includes('configurado'));
  assert.ok(!manual.includes('pendente'));
});

test('endereço do evento segue a regra do servidor', () => {
  assert.equal(normalizeEventSlug('44º Congresso Internacional de Odontologia de São Paulo'), '44-congresso-internacional-de-odontologia-de-sao-paulo');
  assert.equal(isValidEventSlug('ciosp-2027'), true);
  assert.equal(isValidEventSlug('CIOSP 2027'), false);
  assert.equal(isValidEventSlug(''), false);
});

test('orçamento vazio ou inválido fica sem valor, nunca zero', () => {
  assert.equal(parseBudget(''), null);
  assert.equal(parseBudget('abc'), null);
  assert.equal(parseBudget('-10'), null);
  assert.equal(parseBudget('12.500,50'), 12500.5);
  assert.equal(parseBudget('R$ 3.000'), 3000);
});

test('listas ignoram linhas vazias', () => {
  assert.deepEqual(linesToList(' Ana \n\n Bruno '), ['Ana', 'Bruno']);
});
