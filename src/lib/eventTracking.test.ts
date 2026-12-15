import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRACKING_CHANNELS, resolveEventTracking, trackedShortUrl, trackingChannelLabel, trackingFromSearch } from './eventTracking';

function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

test('os 17 canais de divulgação pedidos estão disponíveis', () => {
  assert.deepEqual(TRACKING_CHANNELS.map((c) => c.label), [
    'Grupos de WhatsApp', 'WhatsApp individual', 'Instagram', 'Facebook', 'LinkedIn', 'E-mail marketing',
    'Site institucional', 'E-commerce', 'Mídia paga', 'Palestrantes', 'KOLs', 'Distribuidores', 'Vendedores',
    'Materiais impressos', 'Bancadas do estande', 'Testeira LED', 'Outro canal',
  ]);
  assert.equal(new Set(TRACKING_CHANNELS.map((c) => c.key)).size, 17);
});

test('os cinco UTMs e o código do link são lidos do endereço, inclusive UTM Content', () => {
  assert.deepEqual(trackingFromSearch('?utm_source=grupos&utm_medium=qr&utm_campaign=ciosp-2027&utm_content=grupo-vip-qr-ab2cd3ef&utm_term=led&tl=AB2CD3EF'), {
    utm_source: 'grupos', utm_medium: 'qr', utm_campaign: 'ciosp-2027', utm_content: 'grupo-vip-qr-ab2cd3ef', utm_term: 'led', tracked_link_code: 'ab2cd3ef',
  });
});

test('código de link fora do padrão é ignorado', () => {
  assert.deepEqual(trackingFromSearch('?tl=abc&utm_content=x'), { utm_content: 'x' });
});

test('quem chegou por link rastreável mantém o link ao navegar na mesma sessão', () => {
  const store = memoryStore();
  resolveEventTracking('?utm_source=kol&utm_medium=link&utm_content=dr-joao-link-ab2cd3ef&tl=ab2cd3ef', store);
  assert.deepEqual(resolveEventTracking('', store), {
    utm_source: 'kol', utm_medium: 'link', utm_content: 'dr-joao-link-ab2cd3ef', tracked_link_code: 'ab2cd3ef',
  });
});

test('o endereço atual vence o que estava guardado', () => {
  const store = memoryStore();
  resolveEventTracking('?utm_source=kol&tl=ab2cd3ef', store);
  assert.equal(resolveEventTracking('?utm_source=instagram', store).utm_source, 'instagram');
  assert.equal(resolveEventTracking('?utm_source=bancada&tl=zz2cd3ef', store).tracked_link_code, 'zz2cd3ef');
});

test('sem link rastreável nada é reaproveitado de páginas anteriores', () => {
  const store = memoryStore();
  resolveEventTracking('?utm_source=google&utm_campaign=x', store);
  assert.deepEqual(resolveEventTracking('', store), {});
});

test('endereço curto e nome do canal', () => {
  assert.equal(trackedShortUrl('ab2cd3ef'), 'https://s.smartdent.com.br/ab2cd3ef');
  assert.equal(trackingChannelLabel('testeira_led'), 'Testeira LED');
  assert.equal(trackingChannelLabel(null), 'Sem link rastreável');
});
