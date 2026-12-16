import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEYOND_HIDDEN_SECTIONS, beyondPageSlugBase, beyondPageSlugCandidate, beyondPagePublicSlug, beyondPageStoredSlug, beyondPageUrl } from './beyondPage';

test('endereço é primeiro nome + inicial do sobrenome, sem acentos nem títulos', () => {
  assert.equal(beyondPageSlugBase('Danilo Henrique'), 'danilo_h');
  assert.equal(beyondPageSlugBase('Dra. Érika de Souza Lima'), 'erika_l');
  assert.equal(beyondPageSlugBase('  João  '), 'joao');
  assert.equal(beyondPageSlugBase(''), 'profissional');
});

test('homônimos recebem número e o link público usa /kol/nome.inicial', () => {
  assert.equal(beyondPageSlugCandidate('danilo_h', 1), 'danilo_h');
  assert.equal(beyondPageSlugCandidate('danilo_h', 2), 'danilo_h2');
  assert.equal(beyondPagePublicSlug('danilo_h2'), 'danilo.h2');
  assert.equal(beyondPageUrl('danilo_h'), 'https://www.smartdent.com.br/kol/danilo.h');
  assert.equal(beyondPageUrl('danilo.h'), 'https://www.smartdent.com.br/kol/danilo.h');
});

test('endereço novo e antigo apontam para o mesmo identificador e preservam a sessão', () => {
  assert.equal(beyondPageStoredSlug('danilo.h'), 'danilo_h');
  assert.equal(beyondPageStoredSlug('DANILO_H2'), 'danilo_h2');
  assert.equal(beyondPageStoredSlug('joao'), 'joao');
});

test('página da comunidade não mostra contrato, comissão, performance, preços e meus cursos', () => {
  assert.deepEqual([...BEYOND_HIDDEN_SECTIONS].sort(), ['comissao', 'contrato', 'cursos', 'precos', 'visao']);
});
