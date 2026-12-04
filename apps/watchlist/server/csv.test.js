import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromCsv, parseCsv } from './csv.js';

test('CSV: quotes, doubled quotes, commas and line breaks inside fields, CRLF, a BOM', () => {
  assert.deepEqual(parseCsv('﻿a,b,c\r\n1,"zwei, drei","sagt ""hallo""\nund tschüss"\r\n\r\n4,,6'), [
    ['a', 'b', 'c'],
    ['1', 'zwei, drei', 'sagt "hallo"\nund tschüss'],
    ['4', '', '6'],
  ]);
  assert.deepEqual(parseCsv(''), []);
});

test('Letterboxd diary: one entry per film, every day it was watched, the last rating out of 10', () => {
  const diary = [
    'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date',
    '2024-01-03,Arrival,2016,https://boxd.it/a1,4,,,2024-01-02',
    '2025-06-01,Arrival,2016,https://boxd.it/a2,4.5,Yes,,2025-05-31',
    '2025-06-02,"Crouching Tiger, Hidden Dragon",2000,https://boxd.it/c1,,,,2025-06-02',
  ].join('\n');
  assert.deepEqual(fromCsv(diary, 'diary.csv'), {
    source: 'letterboxd',
    skipped: [],
    entries: [
      { title: 'Arrival', year: 2016, status: 'watched', rating: 9, watches: ['2024-01-02', '2025-05-31'], notes: null },
      { title: 'Crouching Tiger, Hidden Dragon', year: 2000, status: 'watched', rating: null, watches: ['2025-06-02'], notes: null },
    ],
  });
});

test('Letterboxd: watched.csv is seen without a day, watchlist.csv only noted, told apart by the name', () => {
  const csv = 'Date,Name,Year,Letterboxd URI\n2023-04-01,Paris Texas,1984,https://boxd.it/p';
  assert.deepEqual(fromCsv(csv, 'watched.csv').entries.map((e) => [e.status, e.watches]), [['watched', []]]);
  assert.deepEqual(fromCsv(csv, 'watchlist.csv').entries.map((e) => [e.status, e.watches]), [['watchlist', []]]);
  // ratings.csv: half stars
  assert.equal(fromCsv('Date,Name,Year,Letterboxd URI,Rating\n2023-04-01,Heat,1995,x,0.5', 'ratings.csv').entries[0].rating, 1);
});

test('IMDb: rated means seen, films and series apart, episodes and games left out', () => {
  const csv = [
    'Const,Your Rating,Date Rated,Title,Original Title,URL,Title Type,IMDb Rating,Runtime (mins),Year,Genres,Num Votes,Release Date,Directors',
    'tt0133093,9,2020-01-01,The Matrix,The Matrix,https://www.imdb.com/title/tt0133093,Movie,8.7,136,1999,Action,1,1999-03-31,Wachowski',
    'tt0903747,10,2020-01-02,Breaking Bad,,x,TV Series,9.5,49,2008,Drama,1,2008-01-20,',
    'tt0959621,8,2020-01-03,Pilot,,x,TV Episode,9,58,2008,Drama,1,2008-01-20,',
    'tt1234567,,2020-01-04,Merken,,x,tvMiniSeries,7,50,2021,Drama,1,2021-01-01,',
  ].join('\n');
  const { source, entries, skipped } = fromCsv(csv, 'ratings.csv');
  assert.equal(source, 'imdb');
  assert.deepEqual(entries.map((e) => [e.imdbId, e.mode, e.status, e.rating, e.year]), [
    ['tt0133093', 'films', 'watched', 9, 1999],
    ['tt0903747', 'series', 'watched', 10, 2008],
    ['tt1234567', 'series', 'watchlist', null, 2021],
  ]);
  assert.deepEqual(skipped, [{ title: 'Pilot', reason: 'type' }]);
});

test('a CSV of something else is neither', () => {
  assert.equal(fromCsv('a,b\n1,2', 'x.csv'), null);
  assert.equal(fromCsv('', 'x.csv'), null);
});
