export interface CampusLandmark {
  id: string;
  name: string;
  area: "Campus services" | "Halls" | "Teaching & study" | "Campus access";
  aliases: readonly string[];
  handover?: boolean;
}

export const campusLandmarks: readonly CampusLandmark[] = [
  { id: "kdl", name: "Kenneth Dike Library", area: "Teaching & study", aliases: ["KDL", "Main Library", "Kenneth Dike"] },
  { id: "sub", name: "Students' Union Building", area: "Campus services", aliases: ["SUB", "Student Union Building", "Students Union Building"] },
  { id: "security", name: "University Security Office", area: "Campus services", aliases: ["Campus Security", "Security Office"], handover: true },
  { id: "senate", name: "Senate House", area: "Campus services", aliases: ["Senate"] },
  { id: "main-gate", name: "Main Gate", area: "Campus access", aliases: ["UI Main Gate", "Front Gate"] },
  { id: "back-gate", name: "Back Gate", area: "Campus access", aliases: ["UI Back Gate"] },
  { id: "uhs", name: "University Health Service", area: "Campus services", aliases: ["UHS", "Jaja Clinic"] },
  { id: "sports", name: "Sports Complex", area: "Campus services", aliases: ["UI Sports Complex", "Sports Centre"] },
  { id: "tedder", name: "Tedder Hall", area: "Halls", aliases: ["Tedder"] },
  { id: "queen-elizabeth", name: "Queen Elizabeth II Hall", area: "Halls", aliases: ["Queen's Hall", "Queens Hall", "Queen Elizabeth Hall"] },
  { id: "awo", name: "Obafemi Awolowo Hall", area: "Halls", aliases: ["Awo Hall", "Awo", "Awolowo Hall"] },
  { id: "zik", name: "Nnamdi Azikiwe Hall", area: "Halls", aliases: ["Zik Hall", "Zik", "Azikiwe Hall"] },
  { id: "indy", name: "Independence Hall", area: "Halls", aliases: ["Indy Hall", "Indy"] },
  { id: "mellanby", name: "Mellanby Hall", area: "Halls", aliases: ["Mellanby"] },
  { id: "kuti", name: "Kuti Hall", area: "Halls", aliases: ["Kuti", "Ransome Kuti Hall", "Ransome Kuti"] },
  { id: "queen-idia", name: "Queen Idia Hall", area: "Halls", aliases: ["Idia Hall", "Idia"] },
  { id: "sultan-bello", name: "Sultan Bello Hall", area: "Halls", aliases: ["Bello Hall", "Bello"] },
  { id: "alexander-brown", name: "Alexander Brown Hall", area: "Halls", aliases: ["ABH", "Alexander Brown"] },
  { id: "tafawa-balewa", name: "Tafawa Balewa Hall", area: "Halls", aliases: ["Balewa Hall", "Tafawa Balewa"] },
  { id: "abdulsalami-abubakar", name: "Abdulsalami Abubakar Hall", area: "Halls", aliases: ["Abdulsalami Hall", "Abubakar Abdulsalami Hall"] },
  { id: "ogunsheye", name: "Adetowun Ogunsheye Postgraduate Hall", area: "Halls", aliases: ["AOPH", "Ogunsheye Hall"] },
  { id: "alumni", name: "Alumni Hall", area: "Halls", aliases: ["Alumni", "University Alumni Postgraduate Hall"] },
  { id: "science", name: "Faculty of Science", area: "Teaching & study", aliases: ["Science Faculty"] },
  { id: "arts", name: "Faculty of Arts", area: "Teaching & study", aliases: ["Arts Faculty"] },
  { id: "social-sciences", name: "Faculty of Social Sciences", area: "Teaching & study", aliases: ["Social Sciences Faculty"] },
  { id: "law", name: "Faculty of Law", area: "Teaching & study", aliases: ["Law Faculty"] },
  { id: "education", name: "Faculty of Education", area: "Teaching & study", aliases: ["Education Faculty"] },
  { id: "technology", name: "Faculty of Technology", area: "Teaching & study", aliases: ["Technology Faculty", "Tech Faculty"] },
  { id: "agriculture", name: "Faculty of Agriculture", area: "Teaching & study", aliases: ["Agriculture Faculty"] },
  { id: "medical-sciences", name: "Faculty of Basic Medical Sciences", area: "Teaching & study", aliases: ["Basic Medical Sciences", "BMS"] },
  { id: "computer-science", name: "Department of Computer Science", area: "Teaching & study", aliases: ["Computer Science", "Computer Science Department"] },
  { id: "post-office", name: "Post Office", area: "Campus services", aliases: ["UI Post Office"] },
  { id: "staff-club", name: "UI Staff Club", area: "Campus services", aliases: ["Staff Club"] },
  { id: "bookshop", name: "Bookshop", area: "Campus services", aliases: ["UI Bookshop"] },
  { id: "atm-gallery", name: "ATM Gallery (SUB)", area: "Campus services", aliases: ["SUB ATM", "ATM Gallery"] },
  { id: "food-science", name: "Food Science Canteen", area: "Campus services", aliases: ["Food Science"] },
  { id: "zoology", name: "Zoology Car Park", area: "Campus access", aliases: ["Zoology Parking"] },
];

function normalizedPlace(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Map pins and match scoring repeatedly resolve the same public directory.
const byExactName = new Map<string, CampusLandmark>();
for (const place of campusLandmarks) {
  for (const name of [place.name, ...place.aliases]) byExactName.set(normalizedPlace(name), place);
}

export function findCampusLandmark(value: string, directory = campusLandmarks) {
  const requested = normalizedPlace(value);
  if (!requested) return undefined;
  if (directory === campusLandmarks) return byExactName.get(requested);
  return directory.find((place) => [place.name, ...place.aliases].some((name) => normalizedPlace(name) === requested));
}

export function searchCampusLandmarks(value: string, directory = campusLandmarks) {
  const requested = normalizedPlace(value);
  if (!requested) return directory;
  return directory.filter((place) =>
    [place.name, ...place.aliases].some((name) => normalizedPlace(name).includes(requested)));
}
