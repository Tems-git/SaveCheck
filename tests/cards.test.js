// Run with: node --test tests/cards.test.js
const test = require('node:test');
const assert = require('node:assert');
const C = require('../docs/js/cards.js');

test('check digit', () => {
  assert.ok(C.gtinValid('4006381333931'));
  assert.ok(!C.gtinValid('4006381333932'));
  assert.ok(C.gtinValid('96385074'));
  assert.ok(C.gtinValid('036000291452'));
});

test('format guess', () => {
  assert.equal(C.guessFormat('4006381333931'), 'EAN_13');
  assert.equal(C.guessFormat('4006381333932'), 'CODE_128');
  assert.equal(C.guessFormat('96385074'), 'EAN_8');
  assert.equal(C.guessFormat('карта 1'), 'QR_CODE');
});

test('share link round trip', () => {
  const cards = [
    { name: 'Фантастико 🛒', chain: 'Fantastico', value: '4006381333931', format: 'EAN_13' },
    { name: 'dm', chain: '', value: 'AB-123', format: 'CODE_128' },
  ];
  assert.deepEqual(C.decodeCards('Виж: https://real365.store/#card=' + C.encodeCards(cards)), cards);
});

test('damaged or foreign links', () => {
  assert.equal(C.decodeCards('https://real365.store/'), null);
  assert.deepEqual(C.decodeCards('#card=abc'), []);
  assert.deepEqual(C.decodeCards('#card=' + Buffer.from('{"v":2,"c":[]}').toString('base64url')), []);
  // Bad entries are dropped, good ones kept.
  const mixed = { v: 1, c: [['x', '', '123', 'EAN_13'], null, ['ok', '', '123', 'CODE_128']] };
  assert.deepEqual(C.decodeCards('#card=' + Buffer.from(JSON.stringify(mixed)).toString('base64url')).map(c => c.name), ['ok']);
});
