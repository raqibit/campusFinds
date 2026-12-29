import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import { reportPin } from "@/lib/nearby-landmarks";
import type { ItemReport } from "@/lib/types";
import "leaflet/dist/leaflet.css";

const UI_CAMPUS_CENTER: [number, number] = [7.444, 3.899];

export function ReportMap({
  reports,
  selectedId,
  onSelect,
  onOpen,
}: {
  reports: ItemReport[];
  selectedId?: string | null;
  onSelect?: (item: ItemReport) => void;
  onOpen: (item: ItemReport) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef(onOpen);
  const select = useRef(onSelect);
  const [unavailableFor, setUnavailableFor] = useState<ItemReport[] | null>(null);
  const pinned = reports.filter(reportPin).length;

  useEffect(() => {
    open.current = onOpen;
    select.current = onSelect;
  }, [onOpen, onSelect]);

  useEffect(() => {
    if (!host.current) return;
    let disposed = false;
    let map: LeafletMap | undefined;
    const unavailable = () => {
      if (!disposed) setUnavailableFor(reports);
    };

    void import("leaflet")
      .then((L) => {
        if (disposed || !host.current) return;
        map = L.map(host.current, { scrollWheelZoom: false });
        const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        });
        tiles.on("tileerror", unavailable).addTo(map);
        const points: [number, number][] = [];
        for (const item of reports) {
          const pin = reportPin(item);
          if (!pin) continue;
          const point: [number, number] = [pin.latitude, pin.longitude];
          points.push(point);
          const isSelected = selectedId === item.id;
          const wrapper = document.createElement("div");
          wrapper.style.display = "grid";
          wrapper.style.gap = "4px";
          const title = document.createElement("strong");
          title.textContent = item.title;
          const place = document.createElement("small");
          place.textContent = `${item.type === "lost" ? "Lost" : "Found"} · ${item.location}${pin.landmark ? " (landmark centre)" : ""}`;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "View item";
          button.style.cssText =
            "margin-top:4px;padding:4px 8px;border-radius:8px;border:1px solid #d4d8e0;background:#132442;color:#fff;font-size:12px;font-weight:600;cursor:pointer;";
          button.onclick = () => open.current(item);
          wrapper.append(title, place, button);

          const marker = L.circleMarker(point, {
            radius: isSelected ? 10 : 8,
            color: isSelected ? "#e6c47a" : "#ffffff",
            fillColor: item.type === "lost" ? "#b83c4b" : "#187354",
            fillOpacity: 0.96,
            weight: isSelected ? 3 : 2,
          })
            .addTo(map)
            .bindPopup(wrapper);

          marker.on("click", () => {
            select.current?.(item);
          });
        }
        if (points.length) {
          map.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom: 16 });
        } else {
          map.setView(UI_CAMPUS_CENTER, 15);
        }
      })
      .catch(unavailable);

    return () => {
      disposed = true;
      map?.remove();
    };
  }, [reports, selectedId]);

  return (
    <section aria-label="Report locations">
      <div className="report-results-map" ref={host} aria-label="Map of approximate campus report locations" />
      {unavailableFor === reports && (
        <p className="workflow-note" role="status" style={{ paddingInline: 12 }}>
          The map tiles could not load offline. You can still browse every report in the list.
        </p>
      )}
      <p className="workflow-note" style={{ paddingInline: 12, paddingBottom: 8 }}>
        {pinned > 0
          ? `${pinned} of ${reports.length} reports mapped. Pins show approximate areas or landmark centres.`
          : "No mappable locations for these reports. The map shows the University of Ibadan campus."}
      </p>
    </section>
  );
}
