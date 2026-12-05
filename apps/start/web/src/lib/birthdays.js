// Someone in both Contacts and Stammbaum has one birthday on Start: Stammbaum's, which knows the
// family. The same person: the same day, the same first name (no case, accents or umlauts), and
// the same age when both say it. Used by the page (Heute) and the morning summary (server).

const fold = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/ß/g, 'ss').toLowerCase().trim();
export const firstName = (name) => fold(name).split(/\s+/)[0] || '';

// a, b: { name, date, age? }
export function sameBirthday(a, b) {
  if (a.date !== b.date || firstName(a.name) !== firstName(b.name)) return false;
  return !a.age || !b.age || Number(a.age) === Number(b.age);
}

// sections: Heute's [{ app, data }] → the same, Contacts' birthdays without those Stammbaum has
export function withoutTwins(sections) {
  const family = sections.find((s) => s.app === 'stammbaum')?.data?.birthdays;
  if (!Array.isArray(family) || !family.length) return sections;
  return sections.map((s) => {
    if (s.app !== 'contacts' || !Array.isArray(s.data?.birthdays)) return s;
    return { ...s, data: { ...s.data, birthdays: s.data.birthdays.filter((b) => !family.some((f) => sameBirthday(b, f))) } };
  });
}
