import type { CampusLandmark } from "../server/src/config/campus-landmarks";

// Approximate building centres. Only suggest entries in the active UI directory.
// Sources and field verification notes are recorded in docs/TESTING.md.
const points = new Map<string, [number, number]>([
  ["kdl", [7.44641, 3.89659]],
  ["sub", [7.44535, 3.89808]],
  ["queen-elizabeth", [7.4392, 3.89848]],
  ["zik", [7.44039, 3.89673]],
  ["queen-idia", [7.44438, 3.90073]],
  ["sultan-bello", [7.44386, 3.89771]],
  ["indy", [7.43896, 3.8974]],
]);

export function nearbyLandmarks(directory: readonly CampusLandmark[], coords: Pick<GeolocationCoordinates, "latitude" | "longitude" | "accuracy">) {
  const { latitude, longitude, accuracy } = coords;
  if (![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 || accuracy < 0 || accuracy > 150) return [];
  const rad = Math.PI / 180;
  return directory.flatMap(place => {
    const point = points.get(place.id);
    if (!point) return [];
    const [lat, lon] = point;
    const a = Math.sin((lat - latitude) * rad / 2) ** 2 +
      Math.cos(latitude * rad) * Math.cos(lat * rad) * Math.sin((lon - longitude) * rad / 2) ** 2;
    const metres = 12_742_000 * Math.asin(Math.sqrt(a));
    return metres <= 400 ? [{ place, metres }] : [];
  }).sort((a, b) => a.metres - b.metres).slice(0, 3);
}
