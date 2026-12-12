// Rebphil business directory adapter.
// The Rebphil ⇄ Sellora API spec still has to be agreed (Section 6). Until REBPHIL_API_URL is
// set, this returns a clearly-labelled SAMPLE directory of fictional businesses so the lead
// finder can be built and tested. Only opted-in businesses are ever returned.
import { config } from './config.js';

const PLACES = [
  ['Quezon City', 'Metro Manila'], ['Makati', 'Metro Manila'], ['Pasig', 'Metro Manila'], ['Cebu City', 'Cebu'],
  ['Mandaue', 'Cebu'], ['Davao City', 'Davao del Sur'], ['Iloilo City', 'Iloilo'], ['Bacolod', 'Negros Occidental'],
  ['Cagayan de Oro', 'Misamis Oriental'], ['Baguio', 'Benguet'], ['Tagum', 'Davao del Norte'], ['General Santos', 'South Cotabato'],
];
const KINDS = [
  ['School', ['Academy', 'Learning Center', 'Montessori School', 'Integrated School', 'College']],
  ['LGU', ['Municipal Hall', 'City Government Office', 'Barangay Hall']],
  ['Hospital', ['Medical Clinic', 'Hospital', 'Diagnostic Center', 'Dental Clinic']],
  ['Retail', ['Grocery', 'Hardware', 'Pharmacy', 'Trading', 'Mart']],
  ['Restaurant', ['Kainan', 'Grill', 'Bakeshop', 'Café']],
  ['Accounting firm', ['Accounting Services', 'Bookkeeping Office']],
  ['Sports venue', ['Sports Center', 'Badminton Courts', 'Fitness Gym']],
  ['Mining', ['Mining Corp.', 'Aggregates Supply']],
];
const NAMES = ['San Isidro', 'Bayanihan', 'Mabuhay', 'Sampaguita', 'Bagong Pag-asa', 'Maharlika', 'Tala', 'Liwanag', 'Masagana', 'Kalayaan', 'Dalisay', 'Bituin', 'Malaya', 'Silangan', 'Timog', 'Hilaga'];
const PEOPLE = ['Ana Reyes', 'Jose Santos', 'Maria Cruz', 'Paolo Garcia', 'Liza Mendoza', 'Mark Bautista', 'Grace Villanueva', 'Ramon Torres', 'Joy Ramos', 'Carlo Aquino', 'Bea Navarro', 'Rico Flores'];
const SIZES = ['1-10', '11-50', '51-200', '200+'];

let sample;
function sampleDirectory() {
  if (sample) return sample;
  sample = [];
  let i = 0;
  for (const [industry, suffixes] of KINDS) {
    for (let k = 0; k < 9; k++) {
      i++;
      const [city, province] = PLACES[(i * 7) % PLACES.length];
      const name = `${NAMES[(i * 5) % NAMES.length]} ${suffixes[k % suffixes.length]}`;
      sample.push({
        id: `RB-${1000 + i}`,
        business_name: `${name}${k > 4 ? ' ' + city.split(' ')[0] : ''}`,
        industry, city, province,
        size: SIZES[(i * 3) % SIZES.length],
        contact_name: PEOPLE[(i * 11) % PEOPLE.length],
        position: industry === 'School' ? 'Principal' : industry === 'LGU' ? 'Administrative Officer' : 'Owner',
        mobile: `+639${String(170000000 + i * 7919).slice(0, 9)}`,
        email: `contact${i}@example.ph`,
        opted_in: i % 9 !== 0, // a few did not agree to be contacted and must never be returned
        opted_in_at: '2026-06-01T00:00:00.000Z',
        sample: true,
      });
    }
  }
  return sample;
}

export const isSample = () => !config.rebphilApiUrl;

export async function searchDirectory({ q, industry, city, province, size }) {
  if (config.rebphilApiUrl) {
    const u = new URL('/directory/search', config.rebphilApiUrl);
    for (const [k, v] of Object.entries({ q, industry, city, province, size, opted_in: 'true' })) if (v) u.searchParams.set(k, v);
    const r = await fetch(u, { headers: { Authorization: `Bearer ${config.rebphilApiKey}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Rebphil directory returned ${r.status}`);
    const data = await r.json();
    return (data.items || data).filter((b) => b.opted_in);
  }
  const ql = String(q || '').toLowerCase();
  return sampleDirectory().filter(
    (b) =>
      b.opted_in &&
      (!industry || b.industry === industry) &&
      (!city || b.city.toLowerCase().includes(String(city).toLowerCase())) &&
      (!province || b.province.toLowerCase().includes(String(province).toLowerCase())) &&
      (!size || b.size === size) &&
      (!ql || `${b.business_name} ${b.contact_name}`.toLowerCase().includes(ql))
  );
}

export async function getBusinesses(ids) {
  const want = new Set(ids.map(String));
  if (config.rebphilApiUrl) {
    const u = new URL('/directory/businesses', config.rebphilApiUrl);
    u.searchParams.set('ids', [...want].join(','));
    const r = await fetch(u, { headers: { Authorization: `Bearer ${config.rebphilApiKey}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Rebphil directory returned ${r.status}`);
    const data = await r.json();
    return (data.items || data).filter((b) => b.opted_in && want.has(String(b.id)));
  }
  return sampleDirectory().filter((b) => b.opted_in && want.has(b.id));
}

export const SIZE_OPTIONS = SIZES;
