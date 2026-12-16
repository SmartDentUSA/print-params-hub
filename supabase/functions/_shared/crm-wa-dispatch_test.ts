import { assertEquals } from 'jsr:@std/assert@1';
import { crmButtonRole, crmRuleButtons, crmTemplateProblem, renderTemplateBody, sellerCta, sellerGreeting, sellerPhoneDigits, sellerProblem, sellerWaLink } from './crm-wa-dispatch.ts';

const QR = (text: string) => ({ type: 'QUICK_REPLY', text });

Deno.test('modelo liberado ao CRM precisa de dois botões de resposta rápida', () => {
  assertEquals(crmTemplateProblem([QR('Saiba mais'), QR('Me chame no WhatsApp')]), null);
  assertEquals(typeof crmTemplateProblem([QR('Saiba mais')]), 'string');
  assertEquals(typeof crmTemplateProblem([QR('Saiba mais'), { type: 'URL', text: 'Abrir' }]), 'string');
  assertEquals(typeof crmTemplateProblem([QR('Saiba mais'), QR('Sair')]), 'string');
  assertEquals(typeof crmTemplateProblem([QR('Saiba mais'), QR('saiba  MAIS')]), 'string');
});

Deno.test('botão 1 vai ao SDR e botão 2 ao vendedor', () => {
  const rule = crmRuleButtons([QR('Saiba mais'), QR('Me chame no WhatsApp'), QR('Ver ofertas')]);
  assertEquals(rule.length, 2);
  assertEquals(crmButtonRole(rule, 'saiba mais'), 'sdr');
  assertEquals(crmButtonRole(rule, 'Me chame no WhatsApp'), 'seller');
  assertEquals(crmButtonRole(rule, 'Ver ofertas'), null);
  assertEquals(crmButtonRole(rule, ''), null);
});

Deno.test('link do botão 2 abre o WhatsApp do vendedor com a mensagem do lead', () => {
  assertEquals(sellerGreeting('Evandro Silva', 'Maria Souza'), 'Olá Evandro, meu nome é Maria Souza, quero mais informações.');
  assertEquals(sellerGreeting('Evandro Silva', ''), 'Olá Evandro, quero mais informações.');
  const url = sellerWaLink('5516993895371', 'Evandro Silva', 'Maria Souza');
  assertEquals(url.startsWith('https://wa.me/5516993895371?text='), true);
  assertEquals(decodeURIComponent(url.split('text=')[1]), 'Olá Evandro, meu nome é Maria Souza, quero mais informações.');
});

Deno.test('vendedor sem WhatsApp ou sem foto não dispara', () => {
  assertEquals(sellerProblem({ whatsapp_number: '5516993895371', photo_url: 'https://x/y.jpg' }), null);
  assertEquals(typeof sellerProblem({ whatsapp_number: '5516993895371', photo_url: null }), 'string');
  assertEquals(typeof sellerProblem({ whatsapp_number: '', photo_url: 'https://x/y.jpg' }), 'string');
  assertEquals(typeof sellerProblem(null), 'string');
  assertEquals(sellerPhoneDigits('+55 (16) 99389-5371'), '5516993895371');
  assertEquals(sellerPhoneDigits('16993895371'), '5516993895371');
  assertEquals(sellerPhoneDigits('123'), null);
});

Deno.test('mensagem do botão 2 leva a foto e um rótulo de até 20 caracteres', () => {
  const m = sellerCta({ seller_name: 'Evandro Silva', seller_photo_url: 'https://x/y.jpg' }, 'maria souza', 'https://l');
  assertEquals(m.header, { type: 'image', image: { link: 'https://x/y.jpg' } });
  assertEquals(m.action.parameters.display_text, 'Falar com Evandro');
  assertEquals(m.body.text.startsWith('Maria, fale agora com Evandro'), true);
  const long = sellerCta({ seller_name: 'Maximiliano Souza', seller_photo_url: null }, '', 'https://l');
  assertEquals(long.action.parameters.display_text.length <= 20, true);
  assertEquals('header' in long, false);
  assertEquals('header' in sellerCta({ seller_name: 'Ana', seller_photo_url: 'https://x' }, '', 'https://l', false), false);
});

Deno.test('texto do modelo com as variáveis preenchidas', () => {
  assertEquals(renderTemplateBody('Oi {{1}}, veja {{2}}. {{3}}', ['Ana', 'a oferta']), 'Oi Ana, veja a oferta. -');
});
