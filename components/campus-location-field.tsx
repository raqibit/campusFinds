import { campusShortName } from "@/lib/campus";
import { nearbyLandmarks } from "@/lib/nearby-landmarks";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LocateFixed, MapPin, X } from "lucide-react";
import { apiConfigured, listCampusLandmarks } from "@/lib/api";
import { campusLandmarks, findCampusLandmark, searchCampusLandmarks, type CampusLandmark } from "@/server/src/config/campus-landmarks";
import { LocationMapPreview } from "@/components/report-ui";

export type ReportLocation = { label: string; latitude?: number; longitude?: number };

const areaOrder: readonly CampusLandmark["area"][] = [
  "Teaching & study",
  "Halls",
  "Campus services",
  "Campus access",
];

export function CampusLocationField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ReportLocation;
  onChange: (location: ReportLocation) => void;
}) {
  const id = useId();
  const [directory, setDirectory] = useState<readonly CampusLandmark[]>(campusShortName === "UI" ? campusLandmarks : []);
  const [showPlaces, setShowPlaces] = useState(false);
  const [locating, setLocating] = useState(false);
  const [position, setPosition] = useState<GeolocationCoordinates>();
  const nearby = position && campusShortName === "UI" ? nearbyLandmarks(directory, position) : [];
  const [locationError, setLocationError] = useState("");
  const request = useRef(0);
  const pinned = value.latitude !== undefined && value.longitude !== undefined;
  const recognized = findCampusLandmark(value.label, directory);
  const search = value.label.length >= 2 && !recognized ? value.label : "";

  const groupedSuggestions = useMemo(() => {
    const matches = searchCampusLandmarks(search, directory);
    return areaOrder
      .map((area) => ({
        area,
        places: matches.filter((place) => place.area === area),
      }))
      .filter((group) => group.places.length > 0);
  }, [directory, search]);

  useEffect(() => {
    if (!apiConfigured) return;
    const controller = new AbortController();
    void listCampusLandmarks(controller.signal).then(setDirectory).catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => () => { request.current += 1; }, []);

  function changePlace(next: string) {
    request.current += 1;
    setPosition(undefined);
    setLocating(false);
    setLocationError("");
    onChange({ label: next });
  }

  function useDeviceLocation() {
    if (!navigator.geolocation) {
      setLocationError("Device location is unavailable. Enter a UI campus landmark.");
      return;
    }
    const version = ++request.current;
    setPosition(undefined);
    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      (result) => {
        if (version !== request.current) return;
        setLocating(false);
        setPosition(result.coords);
        setShowPlaces(false);
      },
      () => {
        if (version !== request.current) return;
        setLocating(false);
        setLocationError("Your location was unavailable. You can still enter a UI landmark manually.");
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  }

  return (
    <div className="campus-location-field">
      <label htmlFor={id}><span>{label}</span></label>
      <div className="location-entry">
        <div className="input-icon">
          <MapPin size={17} aria-hidden="true" />
          <input
            id={id}
            value={value.label}
            list={id + "-directory"}
            maxLength={150}
            minLength={2}
            required
            onChange={(event) => changePlace(event.target.value)}
            placeholder="UI landmark (e.g. Kenneth Dike Library, Zik Hall)"
          />
          <datalist id={id + "-directory"}>
            {directory.flatMap((place) =>
              [place.name, ...place.aliases].map((name) => (
                <option key={place.id + ":" + name} value={name} label={place.name} />
              )),
            )}
          </datalist>
        </div>
        <button className="location-gps" type="button" disabled={locating} onClick={useDeviceLocation}>
          <LocateFixed size={15} aria-hidden="true" />{locating ? "Locating…" : "Use my location"}
        </button>
      </div>
      {recognized && recognized.name !== value.label && (
        <p className="location-recognized">We’ll save this under {recognized.name}.</p>
      )}
      {locationError && <p className="workflow-error" role="alert">{locationError}</p>}
      {position && <div className="landmark-presets">
        <p className="location-recognized" role="status">{nearby.length
          ? "Nearby UI landmarks, closest first. Choose one to share only its name."
          : "No reliable nearby suggestion. Enter a landmark or browse the list."}</p>
        <div className="landmark-chips">
          {nearby.map(({ place }) => <button type="button" className="landmark-chip"
            key={place.id} onClick={() => changePlace(place.name)}>{place.name}</button>)}
        </div>
        <button type="button" className="landmark-toggle" onClick={() => {
          onChange({ label: value.label || "Current location", latitude: position.latitude, longitude: position.longitude });
          setPosition(undefined);
        }}>Attach my exact map pin instead</button>
        <button type="button" className="landmark-toggle" onClick={() => setPosition(undefined)}>Dismiss</button>
      </div>}
      <div className="landmark-presets">
        <button
          type="button"
          className="landmark-toggle"
          aria-expanded={showPlaces}
          aria-controls={id + "-places"}
          onClick={() => setShowPlaces((visible) => !visible)}
        >
          <MapPin size={13} aria-hidden="true" />
          {showPlaces ? "Hide UI landmarks" : `Browse UI landmarks (${directory.length})`}
        </button>
        <div id={id + "-places"} hidden={!showPlaces}>
          {groupedSuggestions.length > 0 ? (
            <div className="landmark-groups">
              {groupedSuggestions.map((group) => (
                <div key={group.area} className="landmark-group">
                  <span className="landmark-group-title">{group.area}</span>
                  <div className="landmark-chips">
                    {group.places.map((place) => (
                      <button
                        type="button"
                        key={place.id}
                        className="landmark-chip"
                        aria-pressed={recognized?.id === place.id}
                        onClick={() => {
                          changePlace(place.name);
                          setShowPlaces(false);
                        }}
                      >
                        {place.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="location-recognized">Use the place you entered or clear the field to browse UI landmarks.</p>
          )}
        </div>
      </div>
      {pinned && (
        <>
          <LocationMapPreview latitude={value.latitude!} longitude={value.longitude!} label={value.label} />
          <button className="landmark-toggle" type="button" onClick={() => changePlace(value.label)}>
            <X size={14} aria-hidden="true" />Remove location pin
          </button>
        </>
      )}
    </div>
  );
}
