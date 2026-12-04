import { countryName, PATHS } from './util.js';

// The facts on a title's page as links into the library: a person searches for them, a genre or
// a country filters by it. Each fact's value is a list of { text, to }; FactList shows them.
export function factLinks(mode) {
  const library = (query) => ({ path: PATHS[mode].library, query });
  return {
    search: (names) => names.map((name) => ({ text: name, to: library({ q: name }) })),
    genres: (genres) => genres.map((g) => ({ text: g, to: library({ genre: g }) })),
    countries: (codes) => codes.map((code) => ({ text: countryName(code), to: library({ country: code }) })),
  };
}
