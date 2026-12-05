import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, readExport, splitSeries } from './imports.js';
import { cleanBookInput } from './books.js';

test('parseCsv: quotes, doubled quotes, commas and line breaks inside a field', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n\n'), [['a', 'b'], ['x, y', 'say "hi"\nthere']]);
});

test('a series in the title is split off', () => {
  assert.deepEqual(splitSeries('The Way of Kings (The Stormlight Archive, #1)'), { title: 'The Way of Kings', series: 'The Stormlight Archive', seriesIndex: 1 });
  assert.deepEqual(splitSeries('Dune Messiah (Dune #2.5)'), { title: 'Dune Messiah', series: 'Dune', seriesIndex: 2.5 });
  assert.deepEqual(splitSeries('Der Schwarm'), { title: 'Der Schwarm', series: null, seriesIndex: null });
});

const GOODREADS = `Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies
1,"The Way of Kings (The Stormlight Archive, #1)",Brandon Sanderson,"Sanderson, Brandon",,"=""0765326353""","=""9780765326355""",5,4.6,Tor,Hardcover,1007,2010,2010,2024/03/15,2023/01/02,"fantasy, favourites","fantasy (#1)",read,"Wow, what a book",,,2,0
2,Good Omens,Terry Pratchett,"Pratchett, Terry",Neil Gaiman,"=""""","=""""",0,4.2,,Kindle Edition,,2006,1990,,2024/01/01,,,to-read,,,,0,1
3,Der Schwarm,Frank Schätzing,"Schätzing, Frank",,,,0,4,,Audible Audio,,,,,2024/01/01,,,currently-reading,,,,0,0
`;

test('a Goodreads export: status by shelf, stars to 1–10, shelves as tags, earlier reads without a date', () => {
  const { source, books } = readExport(GOODREADS);
  assert.equal(source, 'goodreads');
  const [kings, omens, schwarm] = books;
  assert.equal(kings.title, 'The Way of Kings');
  assert.equal(kings.series, 'The Stormlight Archive');
  assert.equal(kings.seriesIndex, 1);
  assert.deepEqual(kings.isbns, ['9780765326355', '0765326353']);
  assert.equal(kings.status, 'read');
  assert.equal(kings.rating, 10);
  assert.equal(kings.finishedOn, '2024-03-15');
  assert.equal(kings.format, 'physical');
  assert.equal(kings.pages, 1007);
  assert.deepEqual(kings.tags, ['fantasy', 'favourites']);
  assert.equal(kings.notes, 'Wow, what a book');
  assert.deepEqual(kings.reads, [{ startedOn: null, finishedOn: null }]);

  assert.deepEqual(omens.authors, ['Terry Pratchett', 'Neil Gaiman']);
  assert.equal(omens.status, 'unread', 'to-read, but you own a copy');
  assert.equal(omens.rating, null);
  assert.equal(omens.format, 'ebook');
  assert.equal(omens.year, 1990, 'the original year first');
  assert.equal(schwarm.status, 'reading');
  assert.equal(schwarm.format, 'audiobook');

  // What the import gives is what the app checks a book with
  const fields = cleanBookInput(kings);
  assert.equal(fields.series_index, 1);
  assert.equal(fields.finished_on, '2024-03-15');
  assert.deepEqual(fields.isbns, ['9780765326355']);
});

const STORYGRAPH = `Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added,Last Date Read,Dates Read,Read Count,Moods,Pace,Character- or Plot-Driven?,Strong Character Development?,Loveable Characters?,Diverse Characters?,Flawed Characters?,Star Rating,Review,Content Warnings,Content Warning Description,Tags,Owned?
Piranesi,Susanna Clarke,,9781526622426,hardcover,read,2023/01/01,2024/05/09,"2021/02/01-2021/02/10, 2024/05/01-2024/05/09",2,,,,,,,,4.25,Beautiful,,,"cosy, re-read",Yes
Die Wand,Marlen Haushofer,,,digital,did-not-finish,2023/01/01,,2023/06/01-,0,,,,,,,,,,,,,No
Middlemarch,George Eliot,,9780141439549,paperback,to-read,2023/01/01,,,0,,,,,,,,,,,,,No
`;

test('a StoryGraph export: every time you read it, the last one is the book\'s own', () => {
  const { source, books } = readExport(STORYGRAPH);
  assert.equal(source, 'storygraph');
  const [piranesi, wand, middlemarch] = books;
  assert.equal(piranesi.status, 'read');
  assert.equal(piranesi.rating, 9);
  assert.equal(piranesi.startedOn, '2024-05-01');
  assert.equal(piranesi.finishedOn, '2024-05-09');
  assert.deepEqual(piranesi.reads, [{ startedOn: '2021-02-01', finishedOn: '2021-02-10' }]);
  assert.deepEqual(piranesi.tags, ['cosy', 're-read']);
  assert.equal(piranesi.format, 'physical');
  assert.deepEqual(piranesi.isbns, ['9781526622426']);
  assert.equal(wand.status, 'dropped');
  assert.equal(wand.startedOn, '2023-06-01');
  assert.equal(wand.format, 'ebook');
  assert.equal(middlemarch.status, 'want');
});

test('a file that is neither is refused', () => {
  assert.throws(() => readExport('Name,Year\nDune,2021\n'), { code: 'bad_file' });
  assert.throws(() => readExport(''), { code: 'bad_file' });
});
