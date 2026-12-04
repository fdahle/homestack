// Places as files for other map apps: GeoJSON, KML (Google My Maps, Google Earth) and GPX
// (navigation and hiking apps). Pure functions; the places are markers as the server sends them
// (with categories and collections). A trip's stops come in their order and also as one line
// (KML LineString, GPX route), so the trip reads as a route there. What utils/geoImport.js
// reads back: name, description, address, country, link and the group (the first collection).

const escapeXml = (value) => String(value ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]))
const coord = (n) => Number(n).toFixed(6)
const httpUrl = (value) => (typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null)
const label = (m) => m.label || m.address || `${coord(m.lat)}, ${coord(m.lng)}`

// Trip stops in order (those with a stop number), or null when `trip` isn't a trip
export function tripStops(markers, trip) {
  if (!trip?.is_trip) return null
  return markers
    .map((m) => ({ m, pos: m.collections?.find((c) => c.id === trip.id)?.position ?? null }))
    .filter(({ pos }) => pos != null)
    .sort((a, b) => a.pos - b.pos)
    .map(({ m }) => m)
}

export function toGeoJson(markers, { trip = null } = {}) {
  const features = markers.map((m) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [+coord(m.lng), +coord(m.lat)] },
    properties: Object.fromEntries(Object.entries({
      name: m.label || null,
      description: m.description || null,
      address: m.address || null,
      country: m.country || null,
      url: httpUrl(m.external_url),
      image: httpUrl(m.image_url),
      visited: m.visited_at || null,
      planned: m.planned_at || null,
      rating: m.rating ?? null,
      favorite: m.is_favorite ? true : null,
      // The group the import reads back (a folder): the first collection, else the first category
      folder: m.collections?.[0]?.name ?? m.categories?.[0]?.name ?? null,
      categories: m.categories?.length ? m.categories.map((c) => c.name) : null,
      collections: m.collections?.length ? m.collections.map((c) => c.name) : null,
    }).filter(([, v]) => v != null)),
  }))
  const stops = tripStops(markers, trip)
  if (stops?.length > 1) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: stops.map((m) => [+coord(m.lng), +coord(m.lat)]) },
      properties: { name: trip.name },
    })
  }
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2) + '\n'
}

export function toKml(name, markers, { trip = null } = {}) {
  const placemark = (m) => {
    const data = [['url', httpUrl(m.external_url)], ['visited', m.visited_at], ['planned', m.planned_at]].filter(([, v]) => v)
    return [
      '    <Placemark>',
      `      <name>${escapeXml(label(m))}</name>`,
      // Map apps show a description as HTML: the text escaped, its line breaks as <br>
      m.description ? `      <description>${escapeXml(escapeXml(m.description).replace(/\n/g, '<br>'))}</description>` : null,
      m.address ? `      <address>${escapeXml(m.address)}</address>` : null,
      data.length ? `      <ExtendedData>${data.map(([k, v]) => `<Data name="${k}"><value>${escapeXml(v)}</value></Data>`).join('')}</ExtendedData>` : null,
      `      <Point><coordinates>${coord(m.lng)},${coord(m.lat)}</coordinates></Point>`,
      '    </Placemark>',
    ].filter(Boolean).join('\n')
  }
  const stops = tripStops(markers, trip)
  const line = stops?.length > 1 ? [
    '    <Placemark>',
    `      <name>${escapeXml(trip.name)}</name>`,
    `      <LineString><coordinates>${stops.map((m) => `${coord(m.lng)},${coord(m.lat)}`).join(' ')}</coordinates></LineString>`,
    '    </Placemark>',
  ].join('\n') : null
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeXml(name)}</name>`,
    ...(stops ?? markers).map(placemark),
    ...(stops ? markers.filter((m) => !stops.includes(m)).map(placemark) : []),
    line,
    '  </Document>',
    '</kml>',
    '',
  ].filter((l) => l != null).join('\n')
}

export function toGpx(name, markers, { trip = null } = {}) {
  const stops = tripStops(markers, trip)
  const ordered = stops ? [...stops, ...markers.filter((m) => !stops.includes(m))] : markers
  const point = (tag, m, indent) => [
    `${indent}<${tag} lat="${coord(m.lat)}" lon="${coord(m.lng)}">`,
    `${indent}  <name>${escapeXml(label(m))}</name>`,
    m.description ? `${indent}  <desc>${escapeXml(m.description)}</desc>` : null,
    httpUrl(m.external_url) ? `${indent}  <link href="${escapeXml(m.external_url)}"/>` : null,
    tag === 'wpt' && m.collections?.[0] ? `${indent}  <type>${escapeXml(m.collections[0].name)}</type>` : null,
    `${indent}</${tag}>`,
  ].filter(Boolean).join('\n')
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Fernweh" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeXml(name)}</name></metadata>`,
    ...ordered.map((m) => point('wpt', m, '  ')),
    ...(stops?.length > 1 ? ['  <rte>', `    <name>${escapeXml(trip.name)}</name>`, ...stops.map((m) => point('rtept', m, '    ')), '  </rte>'] : []),
    '</gpx>',
    '',
  ].join('\n')
}

export const EXPORT_FORMATS = {
  geojson: { ext: 'geojson', type: 'application/geo+json', build: (name, markers, options) => toGeoJson(markers, options) },
  kml: { ext: 'kml', type: 'application/vnd.google-earth.kml+xml', build: toKml },
  gpx: { ext: 'gpx', type: 'application/gpx+xml', build: toGpx },
}

export function exportFilename(name, ext) {
  return `${(name || 'fernweh').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'fernweh'}.${ext}`
}
