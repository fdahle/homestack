import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportVcard, parseVcard } from './vcard.js';

test('vCard export and import round-trip with company, role, birthday, address, circles and notes', () => {
  const vcf = exportVcard([
    {
      name: 'Anna Schmidt',
      nickname: 'Anni',
      company: 'Acme GmbH',
      role: 'Staff Engineer',
      phone: '+49 170 1234567',
      email: 'anna@example.org',
      birthday: '1990-11-20',
      address: 'Musterstraße 1\n20095 Hamburg',
      city: 'Hamburg',
      circles: ['Arbeit', 'Klettern'],
      notes: 'Mag Kaffee\nKeine Nüsse',
    },
    {
      name: 'Kim',
      birthday: '--03-15',
      circles: [],
    },
  ]);

  const parsed = parseVcard(vcf);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'Anna Schmidt');
  assert.equal(parsed[0].nickname, 'Anni');
  assert.equal(parsed[0].company, 'Acme GmbH');
  assert.equal(parsed[0].role, 'Staff Engineer');
  assert.equal(parsed[0].phone, '+49 170 1234567');
  assert.equal(parsed[0].email, 'anna@example.org');
  assert.equal(parsed[0].birthday, '1990-11-20');
  assert.equal(parsed[0].city, 'Hamburg');
  assert.match(parsed[0].address, /Musterstraße 1/);
  assert.deepEqual(parsed[0].circles, ['Arbeit', 'Klettern']);
  assert.equal(parsed[0].notes, 'Mag Kaffee\nKeine Nüsse');

  assert.equal(parsed[1].name, 'Kim');
  assert.equal(parsed[1].birthday, '--03-15');
});

test('parseVcard handles folded lines, vCard 2.1 quoted-printable UTF-8, and N fallback', () => {
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:2.1',
    'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BCrgen;;;',
    'ORG:Nordwind;Platform',
    'TITLE:Tech Lead',
    'NOTE:Line one\\n',
    ' continued',
    'END:VCARD',
  ].join('\r\n');

  const [p] = parseVcard(vcf);
  assert.equal(p.name, 'Jürgen Müller');
  assert.equal(p.company, 'Nordwind · Platform');
  assert.equal(p.role, 'Tech Lead');
  assert.equal(p.notes, 'Line one\ncontinued');
});

test('a colleague comes back as a colleague, without a circle called "colleague"; an empty file has nobody', () => {
  const vcf = exportVcard([{ name: 'Tim Braun', relation: 'colleague', company: 'Nordwind', circles: ['Arbeit'] }, { name: 'Old', archived: true, circles: [] }]);
  assert.match(vcf, /CATEGORIES:Arbeit,colleague/);
  assert.ok(!vcf.includes('Old'));
  const [tim, ...rest] = parseVcard(vcf);
  assert.equal(rest.length, 0);
  assert.equal(tim.relation, 'colleague');
  assert.deepEqual(tim.circles, ['Arbeit']);
  assert.deepEqual(parseVcard('just some text'), []);
});
