// Sample cities, demo accounts and stays. Used only the first time the server starts
// (when data/db.json has no stays yet; new sample stays are added once to an older database). After that, hosts manage stays from the host page.
//
// DEMO LOGINS (local testing only; change or delete these accounts before going live):
//   Admin   phone 9000000000   password: process.env.ADMIN_PASSWORD or 'admin-demo-2026'
//   Hosts   phones 9000000011 (Anita), 9000000012 (Rahul), 9000000013 (Meera), 9000000014 (Faisal)
//           password for each: 'host-demo-2026'
//   Guests  create an account on /login
const DEMO_HOST_PASSWORD = 'host-demo-2026';
const DEMO_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin-demo-2026';
const img = (id, w = 1200) => `https://images.unsplash.com/photo-${id}?w=${w}&q=75&auto=format&fit=crop`;

const cities = [
  {
    id: 'mangalore',
    name: 'Mangalore',
    region: 'Karnataka, India',
    blurb: 'A port city on the Karnataka coast. Wide beaches like Panambur and Tannirbhavi, old temples and churches, and some of the best seafood on the west coast.',
    bestFor: 'Beaches, seafood, slow weekends',
    image: img('1506953823976-52e1fdc0149a'),
  },
  {
    id: 'udupi',
    name: 'Udupi',
    region: 'Karnataka, India',
    blurb: 'A temple town known for the Sri Krishna Matha and its own cuisine. Malpe beach is ten minutes away, and boats run to St. Mary’s Island and its basalt rock columns.',
    bestFor: 'Temples, food, island day trips',
    image: img('1582510003544-4d00b7f74220'),
  },
  {
    id: 'gokarna',
    name: 'Gokarna',
    region: 'Karnataka, India',
    blurb: 'A quiet temple town with cliff-lined beaches: Kudle, Om, Half Moon and Paradise. Walk the coastal trail between them and stay for the sunsets.',
    bestFor: 'Beach treks, sunsets, quiet',
    image: img('1507525428034-b723cf961d3e'),
  },
  {
    id: 'bangalore',
    name: 'Bangalore',
    region: 'Karnataka, India',
    blurb: 'The garden city, mild all year. Cubbon Park and Lalbagh for mornings, and some of India’s best cafés, bookshops and craft breweries for the rest of the day.',
    bestFor: 'Cafés, parks, work trips',
    image: img('1596176530529-78163a4f7af2'),
  },
  {
    id: 'goa',
    name: 'Goa',
    region: 'India',
    blurb: 'Beaches for every mood: lively in the north, calm in the south. Portuguese-era houses in Fontainhas, old churches, and long lunches by the sea.',
    bestFor: 'Beaches, nightlife, heritage',
    image: img('1512343879784-a960bf40e7f2'),
  },
  {
    id: 'dubai',
    name: 'Dubai',
    region: 'United Arab Emirates',
    blurb: 'The Burj Khalifa skyline, Dubai Marina, the gold and spice souks in Deira, and the desert an hour away. Best between November and March.',
    bestFor: 'Skyline views, shopping, desert',
    image: img('1512453979798-5ea266f8880c'),
  },
];

const P = {
  pool: '1566073771259-6a8506099945',
  resort: '1520250497591-112f2f40a3f4',
  room: '1582719478250-c89cae4dc85b',
  hotel: '1571896349842-33c89424de2d',
  bed: '1505693416388-ac5ce068fe85',
  living: '1502672260266-1c1ef2d93688',
  apt: '1522708323590-d24dbb6b0267',
  beachHouse: '1499793983690-e29da59ef1c2',
  resort2: '1540541338287-41700207dee6',
  modern: '1600596542815-ffad4c1539a9',
  villa: '1613490493576-7fde63acd811',
  house: '1564013799919-ab600027ffc6',
  modern2: '1580587771525-78b9dba3b914',
  interior1: '1600585154340-be6161a56a0c',
  interior2: '1600607687939-ce8a6c25118c',
  room2: '1616594039964-ae9021a400a0',
  room3: '1618773928121-c32242e63f39',
  room4: '1631049307264-da0ec9d70304',
  room5: '1611892440504-42a792e24d32',
  room6: '1590490360182-c33d57733427',
  room7: '1584132967334-10e028bd69f7',
  room8: '1596394516093-501ba68a0ba6',
  pool2: '1602002418082-a4443e081dd1',
  room9: '1615874959474-d609969a20ed',
  room10: '1595576508898-0ad5c879a061',
  apt2: '1560448204-e02f11c3d0e2',
  apt3: '1556020685-ae41abfc9365',
  living2: '1586023492125-27b2c045efd7',
  hotel2: '1551882547-ff40c63fe5fa',
  hotel3: '1542314831-068cd1dbfeeb',
  cabin: '1468824357306-a439d58ccb1c',
};

// Kinds of stay shown on the home page. PGs and long-term rentals are priced per month.
const categories = [
  { id: 'homestay', name: 'Homestays', line: 'Stay with a local family, often with home-cooked food.', unit: 'night', image: img(P.house, 900) },
  { id: 'pg', name: 'PG and co-living', line: 'Furnished rooms with meals, Wi-Fi and housekeeping.', unit: 'month', image: img(P.room5, 900) },
  { id: 'longterm', name: 'Long-term rentals', line: 'Furnished homes rented by the month.', unit: 'month', image: img(P.interior2, 900) },
  { id: 'villa', name: 'Villas', line: 'Private villas, many with their own pool.', unit: 'night', image: img(P.villa, 900) },
  { id: 'beach', name: 'Beach stays', line: 'Huts, cabins and bungalows near the sand.', unit: 'night', image: img(P.beachHouse, 900) },
  { id: 'apartment', name: 'Serviced apartments', line: 'Flats and suites for short city stays.', unit: 'night', image: img(P.apt3, 900) },
  { id: 'farmstay', name: 'Farmstays', line: 'Fields, orchards and quiet mornings.', unit: 'night', image: img(P.cabin, 900) },
];

const hosts = {
  anita: { id: 'anita', name: 'Anita D’Souza', phone: '919000000011', email: '' },
  rahul: { id: 'rahul', name: 'Rahul Shetty', phone: '919000000012', email: '' },
  meera: { id: 'meera', name: 'Meera Kamath', phone: '919000000013', email: '' },
  faisal: { id: 'faisal', name: 'Faisal Rahman', phone: '919000000014', email: '' },
};
const admin = { id: 'admin', name: 'StayEaze Admin', phone: '919000000000', email: '' };

const cityName = (id) => cities.find((c) => c.id === id).name;
let n = 0;
const stay = (city, title, area, type, price, rating, reviews, guests, beds, baths, pics, amenities, host, about) => ({
  id: `s${++n}`,
  city, title, area, type, price, rating, reviews, guests, beds, baths,
  address: `${area}, ${cityName(city)}`,
  pincode: '',
  mapUrl: '',
  images: pics.map((k) => img(P[k])),
  amenities, hostId: host, about,
  ownerName: hosts[host].name,
  ownerPhone: hosts[host].phone,
  active: true,
  approvalStatus: 'approved',
  submittedAt: '2026-12-01T09:00:00.000Z',
  reviewedAt: '2026-12-01T09:00:00.000Z',
  reviewedBy: 'admin',
  rejectionReason: '',
  pendingRevision: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
});

const stays = [
  stay('mangalore', 'Palm courtyard house near Panambur', 'Panambur', 'Entire house', 4200, 4.86, 112, 6, 3, 2, ['house', 'living', 'bed'], ['Wi-Fi', 'Kitchen', 'Parking', 'Garden'], 'anita', 'A tiled-roof family home with a shaded courtyard, five minutes from Panambur beach.'),
  stay('mangalore', 'Sea-view flat on Bendoor', 'Bendoor', 'Apartment', 2900, 4.71, 64, 3, 1, 1, ['apt', 'room2', 'living2'], ['Wi-Fi', 'Air conditioning', 'Lift', 'Workspace'], 'anita', 'A bright one-bedroom on the ninth floor with a balcony facing the Arabian Sea.'),
  stay('mangalore', 'Riverside cottage at Tannirbhavi', 'Tannirbhavi', 'Cottage', 3600, 4.9, 41, 4, 2, 1, ['resort', 'room3', 'bed'], ['Wi-Fi', 'Breakfast', 'Kayaks', 'Parking'], 'rahul', 'A small cottage on the Gurupura river, a short ferry ride from the beach.'),
  stay('mangalore', 'Heritage room in Kodialbail', 'Kodialbail', 'Private room', 1800, 4.64, 88, 2, 1, 1, ['room5', 'interior2', 'living'], ['Wi-Fi', 'Air conditioning', 'Breakfast'], 'rahul', 'A restored Mangalorean room in the old town, walking distance to cafes and the market.'),

  stay('udupi', 'Garden home near Krishna Matha', 'Car Street', 'Entire house', 3400, 4.82, 97, 5, 2, 2, ['house', 'living2', 'room4'], ['Wi-Fi', 'Kitchen', 'Parking', 'Vegetarian meals'], 'rahul', 'A calm family home a short walk from the temple and the best dosa in town.'),
  stay('udupi', 'Malpe beach bungalow', 'Malpe', 'Bungalow', 5200, 4.93, 58, 6, 3, 3, ['beachHouse', 'interior1', 'room6'], ['Wi-Fi', 'Beach access', 'Kitchen', 'Parking'], 'rahul', 'A bungalow behind the dunes at Malpe, with boats to St. Mary’s Island nearby.'),
  stay('udupi', 'Manipal studio with balcony', 'Manipal', 'Apartment', 2100, 4.68, 120, 2, 1, 1, ['apt2', 'room7', 'living'], ['Wi-Fi', 'Air conditioning', 'Workspace', 'Lift'], 'meera', 'A tidy studio near End Point, good for longer stays and remote work.'),
  stay('udupi', 'Paddy-field farmstay', 'Kaup', 'Farmstay', 2600, 4.88, 36, 4, 2, 1, ['cabin', 'room8', 'bed'], ['Breakfast', 'Bicycles', 'Parking', 'Garden'], 'meera', 'Wake up to green fields and a lighthouse on the horizon at Kaup.'),

  stay('gokarna', 'Cliffside hut above Kudle', 'Kudle Beach', 'Hut', 2200, 4.79, 143, 2, 1, 1, ['room7', 'room9', 'bed'], ['Sea view', 'Breakfast', 'Hammock'], 'meera', 'A simple, well-kept hut on the cliff, with steps straight down to Kudle beach.'),
  stay('gokarna', 'Om Beach villa with pool', 'Om Beach', 'Villa', 7800, 4.95, 52, 8, 4, 4, ['villa', 'pool2', 'interior1'], ['Private pool', 'Wi-Fi', 'Kitchen', 'Parking'], 'meera', 'A four-bedroom villa above Om Beach with a pool facing the sunset.'),
  stay('gokarna', 'Temple-town guest room', 'Gokarna town', 'Private room', 1500, 4.6, 76, 2, 1, 1, ['room10', 'living2', 'room3'], ['Wi-Fi', 'Air conditioning', 'Breakfast'], 'anita', 'A quiet room near Mahabaleshwar temple, a walk from Gokarna main beach.'),
  stay('gokarna', 'Half Moon eco cottage', 'Half Moon Beach', 'Cottage', 3100, 4.87, 29, 3, 1, 1, ['beachHouse', 'room8', 'room10'], ['Beach access', 'Solar power', 'Meals'], 'anita', 'A solar-powered cottage reachable only by boat or the coastal trail.'),

  stay('bangalore', 'Indiranagar loft', 'Indiranagar', 'Apartment', 4600, 4.84, 210, 3, 1, 1, ['apt3', 'living', 'room2'], ['Wi-Fi', 'Workspace', 'Air conditioning', 'Lift'], 'faisal', 'A loft on a leafy lane, a few minutes from 12th Main’s cafes and bars.'),
  stay('bangalore', 'Bungalow near Cubbon Park', 'Richmond Town', 'Entire house', 6900, 4.91, 74, 6, 3, 3, ['modern2', 'interior2', 'room4'], ['Wi-Fi', 'Garden', 'Parking', 'Kitchen'], 'faisal', 'A 1940s bungalow with a lawn, close to Cubbon Park and MG Road.'),
  stay('bangalore', 'Koramangala work-ready studio', 'Koramangala', 'Apartment', 2800, 4.73, 156, 2, 1, 1, ['apt2', 'room7', 'living2'], ['Fast Wi-Fi', 'Workspace', 'Air conditioning'], 'faisal', 'Quiet, with a proper desk and a 300 Mbps connection.'),
  stay('bangalore', 'Whitefield family suite', 'Whitefield', 'Serviced suite', 5200, 4.7, 98, 4, 2, 2, ['hotel2', 'room5', 'room6'], ['Pool', 'Gym', 'Breakfast', 'Parking'], 'faisal', 'A two-bedroom serviced suite near ITPL with a pool and gym.'),

  stay('goa', 'Assagao villa with pool', 'Assagao', 'Villa', 12500, 4.96, 88, 10, 5, 5, ['modern', 'pool', 'interior1'], ['Private pool', 'Wi-Fi', 'Chef on request', 'Parking'], 'anita', 'A five-bedroom villa among the trees of Assagao, ten minutes from Anjuna.'),
  stay('goa', 'Fontainhas heritage home', 'Panjim', 'Entire house', 5800, 4.89, 133, 4, 2, 2, ['house', 'living2', 'room3'], ['Wi-Fi', 'Kitchen', 'Air conditioning'], 'anita', 'A Portuguese-era house in the Latin Quarter with original tiles and shutters.'),
  stay('goa', 'Palolem beach cabin', 'Palolem', 'Cabin', 3200, 4.77, 190, 2, 1, 1, ['beachHouse', 'room9', 'bed'], ['Beach access', 'Breakfast', 'Hammock'], 'rahul', 'A wooden cabin a few steps from the sand on South Goa’s calmest bay.'),
  stay('goa', 'Candolim resort suite', 'Candolim', 'Resort suite', 7400, 4.82, 64, 3, 1, 1, ['resort', 'resort2', 'room2'], ['Pool', 'Spa', 'Breakfast', 'Wi-Fi'], 'rahul', 'A suite with a pool view in a small resort near Candolim beach.'),

  stay('dubai', 'Marina skyline apartment', 'Dubai Marina', 'Apartment', 14500, 4.88, 175, 4, 2, 2, ['apt3', 'interior2', 'room4'], ['Pool', 'Gym', 'Wi-Fi', 'Parking'], 'faisal', 'Floor-to-ceiling windows over the Marina, two minutes from JBR beach.'),
  stay('dubai', 'Downtown studio with Burj view', 'Downtown', 'Apartment', 11800, 4.92, 240, 2, 1, 1, ['apt', 'room2', 'living'], ['Pool', 'Wi-Fi', 'Air conditioning', 'Lift'], 'faisal', 'Watch the fountain show from the balcony. Dubai Mall is a short walk.'),
  stay('dubai', 'Palm Jumeirah beach villa', 'Palm Jumeirah', 'Villa', 42000, 4.97, 39, 10, 5, 6, ['villa', 'pool2', 'interior1'], ['Private beach', 'Private pool', 'Wi-Fi', 'Parking'], 'faisal', 'A five-bedroom villa on the fronds with its own stretch of beach.'),
  stay('dubai', 'Desert-edge retreat', 'Al Barari', 'Entire house', 22500, 4.9, 27, 6, 3, 3, ['modern', 'pool', 'room6'], ['Private pool', 'Garden', 'Wi-Fi', 'Parking'], 'faisal', 'A green, quiet home on the edge of the city, close to desert safari pickups.'),

  // monthly stays
  stay('mangalore', 'Furnished 2BHK in Kadri', 'Kadri', 'Apartment', 22000, 4.8, 18, 4, 2, 2, ['apt2', 'living', 'room4'], ['Wi-Fi', 'Kitchen', 'Washing machine', 'Parking'], 'anita', 'A fully furnished two-bedroom flat near Kadri Park. One month minimum; electricity is billed separately.'),
  stay('bangalore', 'HSR Layout 1BHK, monthly', 'HSR Layout', 'Apartment', 28000, 4.76, 22, 2, 1, 1, ['apt3', 'living2', 'room2'], ['Fast Wi-Fi', 'Workspace', 'Kitchen', 'Washing machine'], 'faisal', 'A furnished one-bedroom in HSR Sector 2, close to the Outer Ring Road tech parks. One month minimum.'),
  stay('goa', 'Siolim house for the season', 'Siolim', 'Entire house', 55000, 4.9, 11, 4, 2, 2, ['house', 'interior1', 'room6'], ['Wi-Fi', 'Kitchen', 'Garden', 'Parking'], 'rahul', 'A quiet two-bedroom Goan house by the Chapora river, rented by the month from October to May.'),
  stay('dubai', 'JLT studio, monthly lease', 'Jumeirah Lake Towers', 'Apartment', 135000, 4.72, 30, 2, 1, 1, ['apt', 'room7', 'living'], ['Pool', 'Gym', 'Wi-Fi', 'Bills included'], 'faisal', 'A furnished studio by the JLT lakes, two minutes from the metro. Utilities and Wi-Fi included.'),
  stay('udupi', 'Manipal PG near MAHE', 'Manipal', 'PG room', 9500, 4.62, 64, 1, 1, 1, ['room5', 'room10', 'living2'], ['Wi-Fi', 'Meals', 'Laundry', 'Housekeeping'], 'meera', 'Single rooms for students and interns, a ten-minute walk from the MAHE campus. Three meals a day included.'),
  stay('bangalore', 'Koramangala co-living, private room', 'Koramangala', 'Co-living room', 16500, 4.81, 92, 1, 1, 1, ['room2', 'living', 'apt2'], ['Fast Wi-Fi', 'Workspace', 'Housekeeping', 'Gym'], 'faisal', 'A private room in a shared co-living home with a lounge, kitchen and weekly cleaning. Near Forum Mall.'),
  stay('mangalore', 'Women’s PG in Hampankatta', 'Hampankatta', 'Shared room', 7500, 4.7, 45, 2, 1, 1, ['room10', 'room3', 'living2'], ['Wi-Fi', 'Meals', 'Laundry', 'CCTV'], 'anita', 'A well-run paying-guest home for working women and students, with home-cooked meals. Twin-sharing rooms.'),
  stay('bangalore', 'Mango orchard farmstay, Devanahalli', 'Devanahalli', 'Farmstay', 3900, 4.85, 33, 4, 2, 1, ['cabin', 'resort', 'living2'], ['Breakfast', 'Garden', 'Parking', 'Bicycles'], 'faisal', 'Cottages in a mango orchard, twenty minutes from the airport. A good weekend out of the city.'),
];

// Kind of stay for each sample, in order (s1, s2, ...).
const KINDS = ['homestay', 'apartment', 'homestay', 'homestay', 'homestay', 'beach', 'apartment', 'farmstay', 'beach', 'villa', 'homestay', 'beach',
  'apartment', 'homestay', 'apartment', 'apartment', 'villa', 'homestay', 'beach', 'beach', 'apartment', 'apartment', 'villa', 'villa',
  'longterm', 'longterm', 'longterm', 'longterm', 'pg', 'pg', 'pg', 'farmstay'];
stays.forEach((s, i) => { s.category = KINDS[i]; });

module.exports = { cities, categories, stays, hosts, admin, DEMO_HOST_PASSWORD, DEMO_ADMIN_PASSWORD };
